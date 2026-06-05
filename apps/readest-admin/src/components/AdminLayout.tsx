/**
 * `<AdminLayout />` — global app shell for `apps/readest-admin`.
 *
 * Structure (SGTP §5 layout grid + page-patterns.md):
 *
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ SunReader Admin               [user] [退出]               │   <- top bar
 *   ├──────────┬───────────────────────────────────────────────┤
 *   │ Sidebar  │ children                                       │
 *   │  · 书库  │                                                │
 *   └──────────┴───────────────────────────────────────────────┘
 *
 * Top-right widgets:
 *
 *   - production: SSO `userCode` label + real "退出" button (clears the
 *     cookie pair via `/api/auth/sungrow/logout`, then routes to /auth).
 *   - dev / test (`NODE_ENV !== 'production'`): the legacy `<UserSwitcher />`
 *     mock-user dropdown stays so the existing 143 admin tests + local
 *     dev workflow keep working.
 *
 * Sidebar: single entry "书库" for P1-3a; more menus arrive with P1-3b.
 *
 * Auth fallback for the SHELL is permissive: when no user is resolved
 * (cookie absent, no mock header) the layout still renders without
 * blocking navigation. Individual pages gate their own auth.
 */
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { isDevAuthAllowed, resolveUserFromRequest } from '@/libs/auth';
import { isMockUserCode } from '@/libs/mock-users';
import LogoutButton from './LogoutButton';
import UserSwitcher from './UserSwitcher';

export interface AdminLayoutProps {
  children: ReactNode;
}

async function readCurrentUser(): Promise<{ userCode: string; displayName: string }> {
  const h = await headers();
  const request = new Request('http://localhost/_layout', { headers: h });
  const user = await resolveUserFromRequest(request);
  // `userCode` drives the mock-switcher gate (`isMockUserCode`); `displayName`
  // is the human label shown in the top bar — the SSO Chinese name (卢明) when
  // present, otherwise the userCode.
  return {
    userCode: user?.userCode ?? '',
    displayName: user?.displayName || user?.userCode || '',
  };
}

/**
 * Pages under `/auth` are the login + callback flow. They MUST render
 * outside the AdminLayout chrome (top bar + sidebar) — otherwise we'd show
 * "退出" / 书库 sidebar to an unauthenticated user.
 *
 * Source of truth: the `x-pathname` header set by our own middleware (see
 * `middleware.ts`). We deliberately do NOT consult Next.js' internal
 * `next-url` header — it stays pinned to the prior navigation's URL after
 * a server-side redirect (e.g. `/auth/callback` → `/books`), which caused
 * the post-login `/books` render to hide chrome until a hard reload.
 */
async function isAuthPath(): Promise<boolean> {
  const h = await headers();
  const pathname = h.get('x-pathname') ?? '';
  return pathname.startsWith('/auth');
}

export default async function AdminLayout({ children }: AdminLayoutProps) {
  if (await isAuthPath()) {
    return <div className='bg-background min-h-screen'>{children}</div>;
  }
  const { userCode: currentUser, displayName } = await readCurrentUser();
  const devAuth = isDevAuthAllowed();
  // The mock-user switcher is for swapping a MOCK identity (admin/alice/bob/
  // carol). When a REAL SSO user is logged in (even in dev) — e.g. `luming2`
  // logging in via the test SSO — show the static current-user display (like
  // production) instead of the mock dropdown. Empty/unknown → keep the switcher
  // so the dev fallback still lets you pick a mock user.
  const showMockSwitcher = devAuth && (!currentUser || isMockUserCode(currentUser));

  return (
    <div className='bg-background min-h-screen'>
      {/* Top bar — SGTP §5 page-level padding 24px. */}
      <header className='border-border-light bg-surface px-page-x flex h-14 items-center justify-between border-b'>
        <Link href='/books' className='flex items-center gap-2'>
          <span className='text-heading-4 text-text-primary'>SunReader Admin</span>
        </Link>
        {showMockSwitcher ? (
          <UserSwitcher currentUser={currentUser || 'admin'} />
        ) : (
          <div className='inline-flex items-center gap-2'>
            <span className='text-body-sm text-text-secondary'>当前用户</span>
            <span className='text-body-sm text-text-primary'>{displayName || '—'}</span>
            <LogoutButton />
          </div>
        )}
      </header>

      {/* Sidebar + content. */}
      <div className='flex'>
        <nav
          aria-label='主菜单'
          className='border-border-light bg-surface min-h-[calc(100vh-3.5rem)] w-[200px] shrink-0 border-r'
        >
          <ul className='py-section'>
            <li>
              <Link
                href='/books'
                className='gap-icon-gap px-page-x text-body-sm hover:bg-table-head-background flex items-center py-2 text-[#333333]'
              >
                <svg
                  width='20'
                  height='20'
                  viewBox='0 0 24 24'
                  fill='none'
                  stroke='currentColor'
                  strokeWidth='2'
                  strokeLinecap='round'
                  strokeLinejoin='round'
                  aria-hidden='true'
                >
                  <path d='M4 4h12a2 2 0 0 1 2 2v14H6a2 2 0 0 1-2-2V4z' />
                  <path d='M4 4v14' />
                  <path d='M9 4v16' />
                </svg>
                <span>书库</span>
              </Link>
            </li>
          </ul>
        </nav>

        <main className='flex-1'>{children}</main>
      </div>
    </div>
  );
}
