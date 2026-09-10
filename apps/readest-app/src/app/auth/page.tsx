'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { useTranslation } from '@/hooks/useTranslation';
import { useTheme } from '@/hooks/useTheme';
import { getAuthProvider } from '@/libs/auth';

export default function AuthPage() {
  const _ = useTranslation();
  const searchParams = useSearchParams();

  useTheme({ systemUIVisible: false });

  // Guards and deep-links use `redirect=`; older call sites used `next=`.
  const nextPath = searchParams?.get('next') ?? searchParams?.get('redirect') ?? '/';
  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoStartedRef = useRef(false);

  const handleSungrowLogin = useCallback(async () => {
    const provider = getAuthProvider();
    setError(null);
    try {
      // SungrowSSOProvider.beginLogin redirects via window.location.assign
      // and never resolves on success; the await here only matters for the
      // error path where the env vars are missing.
      await provider.beginLogin(nextPath);
    } catch (err) {
      console.error('beginLogin failed', err);
      setError(err instanceof Error ? err.message : _('Sign-in failed'));
    }
  }, [_, nextPath]);

  useEffect(() => {
    setIsMounted(true);
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    void handleSungrowLogin();
  }, [handleSungrowLogin]);

  if (!isMounted) {
    return null;
  }

  return (
    <div className='bg-base-100 text-base-content flex min-h-screen items-center justify-center px-4 py-12'>
      <div className='w-full max-w-md space-y-6'>
        <header className='text-center'>
          <h1 className='text-2xl font-semibold'>{_('SunReader')}</h1>
          <p className='text-base-content/70 mt-2 text-sm'>
            {_('Sign in to continue to SunReader')}
          </p>
        </header>

        <div className='space-y-4'>
          {error ? (
            <>
              <button type='button' onClick={handleSungrowLogin} className='btn btn-primary w-full'>
                {_('Sign in with iSungrow')}
              </button>
              <p role='alert' className='text-error text-center text-xs'>
                {error}
              </p>
            </>
          ) : (
            <p className='text-base-content/60 text-center text-sm'>
              {_('Redirecting to the iSungrow SSO portal...')}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
