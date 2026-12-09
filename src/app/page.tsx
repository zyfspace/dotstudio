'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { LandingPage } from '@/components/LandingPage';
import { AuthScreen, type AuthMode } from '@/components/AuthScreen';
import { AuthUser, completeOAuthSignIn, getActiveSession } from '@/lib/auth';
import { clearRecoveryState, getRecoveryState } from '@/lib/recovery';

export default function RootHomePage() {
  const router = useRouter();
  const [isMounted, setIsMounted] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<AuthMode>('login');
  const [authRecoveryExpired, setAuthRecoveryExpired] = useState(false);
  const [authInitialEmail, setAuthInitialEmail] = useState<string>('');

  useEffect(() => {
    setIsMounted(true);
    const session = getActiveSession();
    // Opened from a password reset link (Supabase sends it to the site root)
    const recovery = getRecoveryState();
    if (recovery === 'expired') clearRecoveryState();
    if (recovery === 'reset' || (recovery === 'expired' && !session)) {
      setAuthInitialMode(recovery === 'reset' ? 'reset' : 'forgot');
      setAuthRecoveryExpired(recovery === 'expired');
      setAuthModalOpen(true);
      // The reset link signed in through Supabase: it loads the client,
      // which stores that session for the new password.
      import('@/lib/supabase');
    } else if (session) {
      setAuthUser(session);
    } else {
      completeOAuthSignIn().then((user) => {
        if (user) {
          setAuthUser(user);
          router.push('/dashboard');
        }
      });
    }
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark' || savedTheme === 'light') {
      setTheme(savedTheme);
      document.documentElement.setAttribute('data-theme', savedTheme);
    } else {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const initial = prefersDark ? 'dark' : 'light';
      setTheme(initial);
      document.documentElement.setAttribute('data-theme', initial);
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    localStorage.setItem('theme', next);
    document.documentElement.setAttribute('data-theme', next);
  };

  if (!isMounted) return null;

  if (authModalOpen) {
    return (
      <div key="page-auth" className="page-view-transition">
        <AuthScreen
          onSuccess={(user) => {
            setAuthUser(user);
            router.push('/dashboard');
          }}
          theme={theme}
          onToggleTheme={toggleTheme}
          initialMode={authInitialMode}
          initialEmail={authInitialEmail}
          recoveryExpired={authRecoveryExpired}
          onBackToLanding={() => setAuthModalOpen(false)}
        />
      </div>
    );
  }

  return (
    <div key="page-landing" className="page-view-transition">
      <LandingPage
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenAuth={(mode, email) => {
          setAuthInitialMode(mode);
          if (email) setAuthInitialEmail(email);
          setAuthModalOpen(true);
        }}
        authUser={authUser}
        onOpenDashboard={() => router.push('/dashboard')}
      />
    </div>
  );
}
