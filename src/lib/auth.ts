export interface AuthUser {
  id: string;
  name: string;
  studioName?: string;
  email: string;
  createdAt: string;
}

export const AUTH_SESSION_KEY = 'studio-auth-session';
// Legacy client-side account list (stored plaintext passwords); removed on sign-in.
const OAUTH_PENDING_KEY = 'studio-oauth-pending';
const OAUTH_PENDING_MAX_MS = 10 * 60 * 1000;
const LEGACY_USERS_KEY = 'studio-users-list';

export const SESSION_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours strict inactivity limit
export const SESSION_EXPIRED_FLAG = 'studio-session-expired';

export interface StoredSession {
  user: AuthUser;
  lastActive: number;
  expiresAt: number;
}

// Clear all active sessions across localStorage and Supabase
export const clearAuthSession = () => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AUTH_SESSION_KEY);
    import('./supabase').then(({ supabase }) => {
      supabase.auth.signOut().catch(() => {});
    });
  } catch (e) {
    console.error('Failed to clear auth session', e);
  }
};

// Touch session on activity to renew the 24-hour inactivity window
export const touchSession = () => {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const user: AuthUser = parsed.user || (parsed.email ? parsed : null);
    if (!user) return;

    const now = Date.now();
    const payload: StoredSession = {
      user,
      lastActive: now,
      expiresAt: now + SESSION_EXPIRY_MS,
    };
    localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(payload));
  } catch (e) {
    console.error('Failed to touch auth session', e);
  }
};

// Check if previous session was terminated due to timeout
export const checkAndConsumeExpiredNotice = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    const flag = sessionStorage.getItem(SESSION_EXPIRED_FLAG);
    if (flag === '1') {
      sessionStorage.removeItem(SESSION_EXPIRED_FLAG);
      return true;
    }
  } catch (e) {
    console.error('Failed to check expired notice', e);
  }
  return false;
};

// Check if there is an active logged-in session (strictly verifies 24-hour inactivity)
export const getActiveSession = (): AuthUser | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const now = Date.now();

    // Check if session has lastActive/expiresAt timestamps
    if (parsed.lastActive && parsed.expiresAt) {
      const isExpired = now > parsed.expiresAt || (now - parsed.lastActive > SESSION_EXPIRY_MS);
      if (isExpired) {
        clearAuthSession();
        sessionStorage.setItem(SESSION_EXPIRED_FLAG, '1');
        return null;
      }
      // Session is valid; refresh lastActive
      touchSession();
      return parsed.user;
    }

    // Legacy format upgrade (direct AuthUser without timestamps)
    if (parsed.email) {
      const user = parsed as AuthUser;
      const payload: StoredSession = {
        user,
        lastActive: now,
        expiresAt: now + SESSION_EXPIRY_MS,
      };
      localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(payload));
      return user;
    }
  } catch (e) {
    console.error('Failed to load auth session', e);
  }
  return null;
};

// Set logged-in session with 24-hour expiration
export const setAuthSession = (user: AuthUser | null, rememberMe: boolean = true) => {
  if (typeof window === 'undefined') return;
  try {
    if (user && rememberMe) {
      const now = Date.now();
      const payload: StoredSession = {
        user,
        lastActive: now,
        expiresAt: now + SESSION_EXPIRY_MS,
      };
      localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(payload));
    } else if (user) {
      // Not remembered: the Supabase session lasts until the next page load,
      // where the missing local session signs it out.
      localStorage.removeItem(AUTH_SESSION_KEY);
    } else {
      clearAuthSession();
    }
  } catch (e) {
    console.error('Failed to set auth session', e);
  }
};


const toAuthUser = (
  user: { id: string; email?: string; created_at?: string; user_metadata?: Record<string, any> },
  fallback: { name?: string; studioName?: string; email: string }
): AuthUser => ({
  id: user.id,
  name: user.user_metadata?.full_name || user.user_metadata?.name || fallback.name || 'Studio Owner',
  studioName: user.user_metadata?.studio_name || fallback.studioName || '',
  email: (user.email || fallback.email).toLowerCase(),
  createdAt: user.created_at || new Date().toISOString(),
});

// Supabase email & password sign-in
// Tells apart a wrong password from problems the user can fix another way;
// they all used to read as "Email or password incorrect."
const describeSignInError = (error: { code?: string; status?: number; name?: string; message?: string } | null) => {
  if (!error) return 'Email or password incorrect.';
  const code = error.code || '';
  if (code === 'email_not_confirmed') {
    return 'This email is not verified yet. Sign up again with it to get a new code.';
  }
  if (code === 'over_request_rate_limit' || error.status === 429) {
    return 'Too many attempts. Wait a minute, then try again.';
  }
  if (error.name === 'AuthRetryableFetchError' || !error.status || error.status >= 500) {
    return 'Can\'t reach the server. Check your connection and try again.';
  }
  return 'Email or password incorrect. Signed up with Google? Use Continue with Google.';
};

export const signInWithSupabase = async (
  email: string,
  pass: string
): Promise<{ success: boolean; user?: AuthUser; error?: string }> => {
  const cleanEmail = email.trim().toLowerCase();
  try {
    const { supabase } = await import('./supabase');
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: pass,
    });
    if (error || !data.user) {
      return { success: false, error: describeSignInError(error) };
    }
    try {
      localStorage.removeItem(LEGACY_USERS_KEY);
    } catch {}
    return { success: true, user: toAuthUser(data.user, { email: cleanEmail }) };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to sign in. Please try again.' };
  }
};

// Sends a password reset email. The link opens the site, which then asks
// for a new password (see lib/recovery.ts).
export const requestPasswordReset = async (email: string): Promise<{ success: boolean; error?: string }> => {
  try {
    const { supabase } = await import('./supabase');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin,
    });
    if (error) {
      if (error.status === 429 || error.code === 'over_email_send_rate_limit' || error.code === 'over_request_rate_limit') {
        return { success: false, error: 'Too many reset emails. Wait a few minutes, then try again.' };
      }
      if (error.name === 'AuthRetryableFetchError' || !error.status || error.status >= 500) {
        return { success: false, error: 'Can\'t reach the server. Check your connection and try again.' };
      }
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to send the reset email. Please try again.' };
  }
};

// Sets a new password with the session a reset link signed in.
export const updatePasswordWithSupabase = async (
  pass: string
): Promise<{ success: boolean; user?: AuthUser; error?: string }> => {
  try {
    const { supabase } = await import('./supabase');
    const { data: sessionData } = await supabase.auth.getSession();
    if (!sessionData.session) {
      return { success: false, error: 'This reset link has expired. Request a new one.' };
    }
    const { data, error } = await supabase.auth.updateUser({ password: pass });
    if (error || !data.user) {
      if (error?.code === 'same_password') {
        return { success: false, error: 'Use a password different from your old one.' };
      }
      if (error?.code === 'weak_password') {
        return { success: false, error: 'That password is too weak. Try a longer one.' };
      }
      return { success: false, error: error?.message || 'Failed to update password.' };
    }
    return { success: true, user: toAuthUser(data.user, { email: data.user.email || '' }) };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Failed to update password. Please try again.' };
  }
};

// Supabase Google OAuth Sign-in
export const signInWithGoogle = async (): Promise<{ success: boolean; error?: string }> => {
  try {
    const { supabase } = await import('./supabase');
    const redirectUrl = typeof window !== 'undefined' ? window.location.origin : undefined;
    // Marks the redirect back from Google, so the app can tell it apart from a
    // Supabase session that has no local session on purpose ("remember me" off)
    try {
      localStorage.setItem(OAUTH_PENDING_KEY, String(Date.now()));
    } catch {}
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: redirectUrl,
      },
    });
    if (error) {
      localStorage.removeItem(OAUTH_PENDING_KEY);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (e: any) {
    try {
      localStorage.removeItem(OAUTH_PENDING_KEY);
    } catch {}
    return { success: false, error: e?.message || 'Failed to initialize Google Sign-in.' };
  }
};

// Finishes a Google sign-in after the redirect back: turns the Supabase session
// into the local session. Returns null when no Google sign-in is pending.
export const completeOAuthSignIn = async (): Promise<AuthUser | null> => {
  if (typeof window === 'undefined') return null;
  let startedAt = 0;
  try {
    startedAt = Number(localStorage.getItem(OAUTH_PENDING_KEY)) || 0;
    if (!startedAt) return null;
    localStorage.removeItem(OAUTH_PENDING_KEY);
  } catch {
    return null;
  }
  if (Date.now() - startedAt > OAUTH_PENDING_MAX_MS) return null;
  try {
    const { supabase } = await import('./supabase');
    const { data } = await supabase.auth.getSession();
    if (!data.session?.user) return null;
    const user = toAuthUser(data.session.user, { email: data.session.user.email || '' });
    setAuthSession(user, true);
    return user;
  } catch {
    return null;
  }
};

// Supabase Sign Up with Email & OTP
export const signUpWithSupabase = async (
  name: string,
  email: string,
  pass: string,
  studioName?: string
): Promise<{ success: boolean; requiresOtp?: boolean; user?: AuthUser; error?: string }> => {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const cleanStudioName = (studioName || '').trim();

  try {
    const { supabase } = await import('./supabase');
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail,
      password: pass,
      options: {
        data: {
          full_name: cleanName,
          studio_name: cleanStudioName,
        },
      },
    });

    if (error) {
      // If user already registered in Supabase
      return { success: false, error: error.message };
    }

    if (data.session && data.user) {
      const authUser = toAuthUser(data.user, { name: cleanName, studioName: cleanStudioName, email: cleanEmail });
      setAuthSession(authUser);
      return { success: true, requiresOtp: false, user: authUser };
    }

    // Requires OTP verification
    return { success: true, requiresOtp: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Registration failed. Please try again.' };
  }
};

// Supabase Verify OTP 6-Digit Code
export const verifyOtpWithSupabase = async (
  email: string,
  token: string,
  name?: string,
  studioName?: string
): Promise<{ success: boolean; user?: AuthUser; error?: string }> => {
  const cleanEmail = email.trim().toLowerCase();
  const cleanToken = token.trim();

  try {
    const { supabase } = await import('./supabase');
    const { data, error } = await supabase.auth.verifyOtp({
      email: cleanEmail,
      token: cleanToken,
      type: 'signup',
    });

    if (error) {
      return { success: false, error: error.message || 'Invalid or expired verification code.' };
    }

    if (!data.user) {
      return { success: false, error: 'Invalid or expired verification code.' };
    }
    const authUser = toAuthUser(data.user, { name, studioName, email: cleanEmail });

    setAuthSession(authUser);
    return { success: true, user: authUser };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Could not verify the code.' };
  }
};

// Supabase Resend OTP Code
export const resendOtpWithSupabase = async (
  email: string
): Promise<{ success: boolean; error?: string }> => {
  const cleanEmail = email.trim().toLowerCase();
  try {
    const { supabase } = await import('./supabase');
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: cleanEmail,
    });
    if (error) {
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message || 'Could not resend the code.' };
  }
};

