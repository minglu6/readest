'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { useAuth } from '@/context/AuthContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useTheme } from '@/hooks/useTheme';
import { getAuthProvider } from '@/libs/auth';
import { buildMockSession } from '@/libs/auth/MockAuthProvider';

/**
 * Resolve the active provider id from the public env var. Mirrors the logic
 * inside `getAuthProvider()` but is safe to call at render time without
 * forcing the provider singleton to instantiate.
 */
const resolveProviderId = (): 'mock' | 'sungrow' => {
  const raw = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  if (raw === 'sungrow') return 'sungrow';
  return 'mock';
};

const LOCALE_OPTIONS = [
  { value: 'zh_CN', label: '简体中文 (zh_CN)' },
  { value: 'en', label: 'English (en)' },
  { value: 'zh_TW', label: '繁體中文 (zh_TW)' },
];

export default function AuthPage() {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { login } = useAuth();

  useTheme({ systemUIVisible: false });

  const providerId = useMemo(() => resolveProviderId(), []);
  const nextPath = searchParams?.get('next') ?? '/';

  const [userCode, setUserCode] = useState('');
  const [userNo, setUserNo] = useState('');
  const [locale, setLocale] = useState('zh_CN');
  const [submitting, setSubmitting] = useState(false);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleMockSubmit = useCallback(
    (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!userCode.trim() || !userNo.trim()) return;
      setSubmitting(true);
      try {
        const session = buildMockSession({
          userCode: userCode.trim(),
          userNo: userNo.trim(),
          locale,
        });
        login(session.tokens.accessToken, session.identity);
        router.push(nextPath);
      } finally {
        setSubmitting(false);
      }
    },
    [userCode, userNo, locale, login, router, nextPath],
  );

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
          <h1 className='text-2xl font-semibold'>{_('Readest')}</h1>
          <p className='text-base-content/70 mt-2 text-sm'>{_('Sign in to continue to Readest')}</p>
        </header>

        {providerId === 'mock' ? (
          <form onSubmit={handleMockSubmit} className='space-y-4' aria-label={_('Mock sign in')}>
            <div className='space-y-1'>
              <label htmlFor='auth-user-code' className='block text-sm font-medium'>
                {_('userCode')}
              </label>
              <input
                id='auth-user-code'
                type='text'
                autoComplete='username'
                required
                value={userCode}
                onChange={(e) => setUserCode(e.target.value)}
                className='eink-bordered input input-bordered w-full'
                placeholder={_('e.g. zhangsan')}
              />
            </div>

            <div className='space-y-1'>
              <label htmlFor='auth-user-no' className='block text-sm font-medium'>
                {_('userNo')}
              </label>
              <input
                id='auth-user-no'
                type='text'
                autoComplete='off'
                required
                value={userNo}
                onChange={(e) => setUserNo(e.target.value)}
                className='eink-bordered input input-bordered w-full'
                placeholder={_('Employee number')}
              />
            </div>

            <div className='space-y-1'>
              <label htmlFor='auth-locale' className='block text-sm font-medium'>
                {_('Locale')}
              </label>
              <select
                id='auth-locale'
                value={locale}
                onChange={(e) => setLocale(e.target.value)}
                className='eink-bordered select select-bordered w-full'
              >
                {LOCALE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type='submit'
              disabled={!userCode.trim() || !userNo.trim() || submitting}
              className='btn btn-primary w-full'
            >
              {submitting ? _('Signing in...') : _('Sign in')}
            </button>

            <p className='text-base-content/60 text-center text-xs'>
              {_('Mock provider — local development only.')}
            </p>
          </form>
        ) : (
          <div className='space-y-4'>
            <button type='button' onClick={handleSungrowLogin} className='btn btn-primary w-full'>
              {_('Sign in with iSungrow')}
            </button>
            <p className='text-base-content/60 text-center text-xs'>
              {_('You will be redirected to the iSungrow SSO portal.')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
