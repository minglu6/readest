'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import { useTranslation } from '@/hooks/useTranslation';
import { useTheme } from '@/hooks/useTheme';
import { getAuthProvider } from '@/libs/auth';

export default function AuthPage() {
  const _ = useTranslation();
  const searchParams = useSearchParams();

  useTheme({ systemUIVisible: false });

  const nextPath = searchParams?.get('next') ?? '/';
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleSungrowLogin = useCallback(async () => {
    const provider = getAuthProvider();
    try {
      // SungrowSSOProvider.beginLogin redirects via window.location.assign
      // and never resolves on success; the await here only matters for the
      // error path where the env vars are missing.
      await provider.beginLogin(nextPath);
    } catch (err) {
      console.error('beginLogin failed', err);
    }
  }, [nextPath]);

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
          <button type='button' onClick={handleSungrowLogin} className='btn btn-primary w-full'>
            {_('Sign in with iSungrow')}
          </button>
          <p className='text-base-content/60 text-center text-xs'>
            {_('You will be redirected to the iSungrow SSO portal.')}
          </p>
        </div>
      </div>
    </div>
  );
}
