'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { handleSungrowCallback } from '@/libs/auth/SungrowSSOProvider';

/**
 * Sungrow SSO OAuth2 callback handler for SunReader Admin.
 *
 * Mirrors `apps/readest-app`'s callback. Differences:
 *
 * - On success the cookie pair (access + refresh + user) is also written so
 *   Server Components (e.g. the `/books` page) can read the session via
 *   `next/headers`. Cookie writes happen inside `handleSungrowCallback`
 *   (non-httpOnly from JS) and inside the `/api/auth/sungrow/exchange` BFF
 *   route (httpOnly refresh token).
 * - On success we always route to `/books` (the only first-class page right
 *   now); the `returnTo` value plumbed through OAuth state still wins when
 *   the user kicked off login from a deep link.
 *
 * Navigation MUST be a full document load (`window.location.replace`), not
 * `router.replace`. Soft client navigation after writing cookies leaves
 * `<AdminLayout>` on the prior `/auth/*` chrome branch (x-pathname / RSC
 * cache) until a hard reload — the shell (sidebar + top bar) only appears
 * after refresh. A full navigation re-runs middleware with the real path
 * and sends the new cookies on the first `/books` request.
 */
export default function AdminAuthCallback() {
  const searchParams = useSearchParams();
  const [statusMessage, setStatusMessage] = useState('正在完成登录…');
  const hasRunRef = useRef(false);

  useEffect(() => {
    // React StrictMode double-invokes effects in dev; the OAuth exchange is
    // single-use, so guard the body to run at most once.
    if (hasRunRef.current) return;
    hasRunRef.current = true;

    const params = searchParams ?? new URLSearchParams();
    const upstreamError = params.get('error');
    if (upstreamError) {
      setStatusMessage('登录失败，正在跳转…');
      window.location.replace(`/auth?error=${encodeURIComponent(upstreamError)}`);
      return;
    }

    void (async () => {
      try {
        const { returnTo } = await handleSungrowCallback(params);
        window.location.replace(returnTo || '/books');
      } catch (err) {
        console.error('[sungrow-callback] failed', err);
        setStatusMessage('登录失败，正在跳转…');
        window.location.replace('/auth?error=callback_failed');
      }
    })();
  }, [searchParams]);

  return (
    <main className='bg-background flex min-h-screen items-center justify-center px-4 py-12 text-center'>
      <div className='bg-surface p-card rounded-lg'>
        <p className='text-body text-text-primary'>{statusMessage}</p>
      </div>
    </main>
  );
}
