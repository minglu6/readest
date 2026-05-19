'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';

import Button from '@/components/Button';
import { SungrowSSOProvider } from '@/libs/auth/SungrowSSOProvider';

/**
 * SunReader Admin login page. Single button → kicks off the iSungrow SSO
 * authorize redirect. After the user authenticates upstream they land on
 * `/auth/callback` which exchanges the code via the BFF and routes them
 * back to the originating `next` query path (defaults to `/books`).
 *
 * SGTP styling: this page deliberately uses the spec `<Button>` instead of
 * daisyui classes (the readest-app login is daisyui-based). Hex/spacing/
 * surface tokens come from `tokens.md`.
 */
export default function AdminAuthPage() {
  const searchParams = useSearchParams();
  const nextPath = searchParams?.get('next') ?? '/books';
  // Keep the provider stable across renders so any in-flight state inside
  // the class doesn't get torn down.
  const provider = useMemo(() => new SungrowSSOProvider(), []);

  const [isMounted, setIsMounted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleSungrowLogin = useCallback(async () => {
    setError(null);
    try {
      // beginLogin redirects via window.location.assign and never resolves on
      // success; the catch path covers the missing-env case.
      await provider.beginLogin(nextPath);
    } catch (err) {
      console.error('beginLogin failed', err);
      setError(err instanceof Error ? err.message : '登录失败');
    }
  }, [nextPath, provider]);

  if (!isMounted) {
    return null;
  }

  return (
    <main className='bg-background flex min-h-screen items-center justify-center px-4 py-12'>
      <div className='bg-surface p-card w-full max-w-md rounded-lg shadow-sm'>
        <header className='text-center'>
          <h1 className='text-heading-2 text-text-primary'>SunReader Admin</h1>
          <p className='text-body-sm text-text-secondary mt-section'>
            登录以继续访问 SunReader 管理后台
          </p>
        </header>

        <div className='mt-section space-y-section'>
          <Button onClick={handleSungrowLogin} className='w-full'>
            使用 iSungrow 登录
          </Button>
          <p className='text-caption text-text-tip text-center'>
            将跳转至 iSungrow 统一身份认证页面。
          </p>
          {error ? (
            <p role='alert' className='text-caption text-error text-center'>
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </main>
  );
}
