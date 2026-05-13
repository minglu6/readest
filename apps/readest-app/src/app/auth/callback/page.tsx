'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@/hooks/useTranslation';

/**
 * PR2 stub for the OAuth callback page.
 *
 * The previous implementation pulled `access_token` / `refresh_token` from
 * the URL hash and handed them to the (now-removed) Supabase auth helper.
 * The new Sungrow flow uses an authorization-code grant — the `code`
 * exchange logic lands in PR3 together with `SungrowSSOProvider`.
 *
 * Until then, this page simply informs the user and redirects back to the
 * login page after a short delay so the route does not 404 if some legacy
 * link arrives here.
 */
export default function AuthCallback() {
  const _ = useTranslation();
  const router = useRouter();

  useEffect(() => {
    const timer = setTimeout(() => {
      router.replace('/auth');
    }, 3000);
    return () => clearTimeout(timer);
  }, [router]);

  return (
    <div className='bg-base-100 text-base-content flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center'>
      <span className='loading loading-infinity loading-lg' aria-hidden='true' />
      <p className='max-w-md text-sm'>
        {_('Sungrow OAuth callback handler will be implemented in PR3.')}
      </p>
      <p className='text-base-content/60 max-w-md text-xs'>
        {_('Redirecting to the login page...')}
      </p>
    </div>
  );
}
