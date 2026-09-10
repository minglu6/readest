'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@/hooks/useTranslation';
import { useAuth } from '@/context/AuthContext';
import { handleSungrowCallback } from '@/libs/auth/SungrowSSOProvider';

/**
 * Sungrow SSO OAuth2 callback handler.
 *
 * The user lands here after iSungrow redirects them back with either:
 *   - `?code=...&state=...`  → exchange via BFF + persist identity
 *   - `?error=...`            → bounce to /auth/error with the upstream reason
 *
 * State validation happens inside `handleSungrowCallback` (CSRF guard).
 * For `mock` mode, this route should not normally be reached; if it is, we
 * just send the user back to `/`.
 */
export default function AuthCallback() {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();
  const [statusMessage, setStatusMessage] = useState(_('Completing sign-in...'));
  const hasRunRef = useRef(false);

  useEffect(() => {
    // React 18 StrictMode double-invokes effects in dev; the OAuth exchange
    // is single-use, so guard the body to run at most once.
    if (hasRunRef.current) return;
    hasRunRef.current = true;

    // Default to sungrow when unset — matches getAuthProvider() (production
    // always uses SungrowSSOProvider unless NODE_ENV!==production && mock).
    // An unset NEXT_PUBLIC_AUTH_PROVIDER must NOT skip the code exchange, or
    // SSO login appears to succeed while the menu stays on "Sign in".
    const providerId = process.env['NEXT_PUBLIC_AUTH_PROVIDER'] ?? 'sungrow';
    if (providerId !== 'sungrow') {
      router.replace('/');
      return;
    }

    const params = searchParams ?? new URLSearchParams();
    const upstreamError = params.get('error');
    if (upstreamError) {
      router.replace(`/auth/error?reason=${encodeURIComponent(upstreamError)}`);
      return;
    }

    void (async () => {
      try {
        const { session, returnTo } = await handleSungrowCallback(params);
        login(session.tokens.accessToken, session.identity);
        router.replace(returnTo || '/');
      } catch (err) {
        console.error('[sungrow-callback] failed', err);
        setStatusMessage(_('Sign-in failed. Redirecting...'));
        router.replace('/auth/error?reason=callback_failed');
      }
    })();
  }, [_, login, router, searchParams]);

  return (
    <div className='bg-base-100 text-base-content flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center'>
      <span className='loading loading-infinity loading-lg' aria-hidden='true' />
      <p className='max-w-md text-sm'>{statusMessage}</p>
    </div>
  );
}
