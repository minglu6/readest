'use client';

/**
 * Production logout button — clears the SSO cookie pair + localStorage
 * mirror, then navigates to iSungrow `/uaa/logout` with Referer set to a
 * fresh authorize URL so the user lands on the SSO login form (AuthPage
 * auto-starts SSO; skipping IdP logout would silently re-authenticate).
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SungrowSSOProvider } from '@/libs/auth/SungrowSSOProvider';
import Button from './Button';

export default function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const onLogout = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const provider = new SungrowSSOProvider();
      const redirected = await provider.logout({ active: true });
      if (!redirected) {
        router.replace('/auth');
      }
    } catch (err) {
      console.error('[admin] logout failed', err);
      router.replace('/auth');
    }
  };

  return (
    <Button variant='secondary' onClick={onLogout} disabled={busy}>
      退出
    </Button>
  );
}
