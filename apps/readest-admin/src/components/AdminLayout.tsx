/**
 * `<AdminLayout />` — global app shell for `apps/readest-admin`.
 *
 * Structure (SGTP §5 layout grid + page-patterns.md):
 *
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ SunReader Admin               [user dropdown] [退出]      │   <- top bar
 *   ├──────────┬───────────────────────────────────────────────┤
 *   │ Sidebar  │ children                                       │
 *   │  · 书库  │                                                │
 *   └──────────┴───────────────────────────────────────────────┘
 *
 * - Top bar: brand title left-aligned, `<UserSwitcher />` right-aligned.
 *   Mock user is resolved server-side via `resolveUserFromRequest` so the
 *   header text is in sync with the cookie + visibility filter.
 * - Sidebar: single entry "书库" for P1-3a; more menus arrive with P1-3b.
 *   Default icon color `#333333`, selected uses the SGTP two-color rule
 *   (`#333333` + `#FF7900`).
 * - Layout is responsive-agnostic (PRD: no mobile responsive in P1-3a). Min
 *   width on the sidebar keeps the menu legible at typical admin viewports.
 *
 * Auth fallback: when no mock user is set yet (cookie absent, header absent),
 * the layout still renders but the user dropdown defaults to `admin` — the
 * shell never blocks navigation. Pages still gate their own auth (see
 * `/books` page).
 */
import { headers } from 'next/headers';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { resolveUserFromRequest } from '@/libs/auth';
import UserSwitcher from './UserSwitcher';

export interface AdminLayoutProps {
  children: ReactNode;
}

async function readCurrentUserCode(): Promise<string> {
  const h = await headers();
  const request = new Request('http://localhost/_layout', { headers: h });
  const user = await resolveUserFromRequest(request);
  return user?.userCode ?? 'admin';
}

export default async function AdminLayout({ children }: AdminLayoutProps) {
  const currentUser = await readCurrentUserCode();

  return (
    <div className='bg-background min-h-screen'>
      {/* Top bar — SGTP §5 page-level padding 24px. */}
      <header className='border-border-light bg-surface px-page-x flex h-14 items-center justify-between border-b'>
        <Link href='/books' className='flex items-center gap-2'>
          <span className='text-heading-4 text-text-primary'>SunReader Admin</span>
        </Link>
        <UserSwitcher currentUser={currentUser} />
      </header>

      {/* Sidebar + content. The sidebar is a 200px column; content uses the
          remaining width with SGTP page-level padding. */}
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
                {/* SGTP §6.1 line icon, 20x20 menu size (§6.2). Selected state
                    would swap the secondary stroke to `#FF7900` per §6.3
                    "two-color rule" — when we have route-aware highlighting,
                    we'll set `text-primary` on the active link. */}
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
