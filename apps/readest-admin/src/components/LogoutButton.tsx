'use client';

/**
 * Production logout button — clears the SSO cookie pair + localStorage
 * mirror and routes back to `/auth`.
 *
 * Uses the SungrowSSOProvider.logout() helper rather than calling the BFF
 * directly so the same code path runs for both the cookie-mirror branch and
 * the localStorage branch.
 *
 * The SSO logout endpoint (`/uaa/logout`) is currently NOT invoked for the
 * admin app because the iSungrow Referer-based logout flow blocks for ~30s
 * on SIT and isn't useful before the IdP-level session is shared with other
 * clients. We clear our own cookies and trust the user to log out of the
 * IdP elsewhere. P1+ revisits global single sign-out.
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
      // `active: false` to skip the upstream IdP logout redirect (see comment
      // above). Only our local cookies / localStorage are cleared.
      await provider.logout({ active: false });
    } catch (err) {
      console.error('[admin] logout failed', err);
    } finally {
      router.replace('/auth');
    }
  };

  return (
    <Button variant='secondary' onClick={onLogout} disabled={busy}>
      退出
    </Button>
  );
}
