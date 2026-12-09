// Password reset links land on the site with the Supabase result in the URL
// hash (implicit flow): "#access_token=...&type=recovery" on success, or
// "#error=...&error_code=otp_expired" when the link is used up or expired.
// Supabase strips the hash once it reads it, so it is noted here first.

const RECOVERY_KEY = 'studio-password-recovery';
const RECOVERY_MAX_MS = 60 * 60 * 1000;

export type RecoveryState = 'reset' | 'expired' | null;

export const captureRecoveryFromUrl = () => {
  if (typeof window === 'undefined') return;
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return;
  const params = new URLSearchParams(hash);
  let state: RecoveryState = null;
  if (params.get('type') === 'recovery' && params.get('access_token')) state = 'reset';
  else if (params.get('error_code') === 'otp_expired') state = 'expired';
  if (!state) return;
  try {
    sessionStorage.setItem(RECOVERY_KEY, JSON.stringify({ state, at: Date.now() }));
  } catch {}
};

export const getRecoveryState = (): RecoveryState => {
  if (typeof window === 'undefined') return null;
  captureRecoveryFromUrl();
  try {
    const raw = sessionStorage.getItem(RECOVERY_KEY);
    if (!raw) return null;
    const { state, at } = JSON.parse(raw);
    if (Date.now() - at > RECOVERY_MAX_MS) {
      sessionStorage.removeItem(RECOVERY_KEY);
      return null;
    }
    return state === 'reset' || state === 'expired' ? state : null;
  } catch {
    return null;
  }
};

export const clearRecoveryState = () => {
  try {
    sessionStorage.removeItem(RECOVERY_KEY);
  } catch {}
};
