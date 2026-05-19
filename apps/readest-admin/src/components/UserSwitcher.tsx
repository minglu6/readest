'use client';
/**
 * `<UserSwitcher />` — mock-user dropdown for the AdminLayout top bar.
 *
 * Per PRD Q2: the P1-3a iteration replaces a dedicated `/users` admin page
 * with a 3-option dropdown that swaps the in-browser mock identity. The
 * server reads the user via the `mock-user` cookie (see `libs/auth.ts`).
 *
 * UX:
 *
 * - Renders the current user code with a SGTP outlined-secondary button
 *   chrome (no shadow per §7.5).
 * - Clicking opens a dropdown with the three options (admin / alice / bob).
 *   Selecting one POSTs `/api/admin/mock-user` then reloads.
 * - A separate "退出" button (the shared `<LogoutButton />`) is rendered
 *   next to the dropdown. P0-1 wired this to the SSO logout flow so dev
 *   testers can clear the SSO cookies + localStorage and bounce to /auth.
 *
 * SGTP compliance:
 *
 * - Falls back to the `<Select />` semantic (forms.md §9.2 dropdown panel
 *   colors: bg `#FFFFFF`, hover `#F2F3F7`, selected text `#FF9233`).
 * - All hex literals come from the spec; no new visual tokens introduced.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { getDepartmentLabel, getSecrecyLabel } from '../libs/business';
import { listMockUsersForUI } from '../libs/mock-users';
import Button from './Button';
import LogoutButton from './LogoutButton';

export interface UserSwitcherProps {
  /** Currently active mock user code, e.g. 'admin'. */
  currentUser: string;
  /** Options to show in the dropdown. Defaults to the mock user roster. */
  options?: ReadonlyArray<{ value: string; label: string }>;
}

/**
 * Build the dropdown options from the canonical mock user roster
 * (`libs/auth.ts → MOCK_USERS`) and the canonical business glossary
 * (`libs/business.ts → DEPARTMENTS / SECRECY_LEVELS`).
 *
 * `'*'` (company-wide) departments render the `'全公司'` label from
 * `DEPARTMENTS` rather than inventing a new string here — that way the
 * UserSwitcher never re-declares any business vocabulary.
 */
function buildDefaultOptions(): ReadonlyArray<{ value: string; label: string }> {
  return listMockUsersForUI().map((u) => ({
    value: u.userCode,
    label: `${u.userCode}（${getDepartmentLabel(u.primaryDepartment)} / ${getSecrecyLabel(u.maxSecrecy)}）`,
  }));
}

export default function UserSwitcher({ currentUser, options }: UserSwitcherProps) {
  // Defaults are derived from the canonical mock-user roster + business
  // glossary. Memoize so we don't rebuild every render.
  const defaults = useMemo(buildDefaultOptions, []);
  const opts = options ?? defaults;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  // Close the dropdown on outside click. SGTP doesn't define a Popover atom
  // for P1-3, so we fall back to the closest-semantic Select dropdown
  // behavior (forms.md §9.2): click outside dismisses.
  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      if (!wrapperRef.current) return;
      if (event.target instanceof Node && wrapperRef.current.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const handleSelect = async (next: string) => {
    // Close the dropdown immediately for UX.
    setOpen(false);
    // Always POST — do NOT short-circuit when `next === currentUser`. AdminLayout
    // falls back to `currentUser = 'admin'` when no `mock-user` cookie exists, so
    // a first-time visitor clicking the displayed `admin` option would otherwise
    // skip the POST and never write the cookie. `Set-Cookie` is idempotent: the
    // extra round-trip is cheap, the bug fix is one branch removed.
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/mock-user', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userCode: next }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `切换失败：HTTP ${res.status}`);
      }
      // Cookie is set — reload so server components re-render with the new user.
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : '切换失败');
      setBusy(false);
    }
  };

  return (
    <div ref={wrapperRef} className='relative inline-flex items-center gap-2'>
      <span className='text-body-sm text-text-secondary'>当前用户</span>
      <Button
        variant='secondary'
        onClick={() => setOpen((v) => !v)}
        disabled={busy}
        aria-haspopup='listbox'
        aria-expanded={open}
      >
        {currentUser}
        <span className='ml-2 inline-block translate-y-px'>
          {/* Caret — `currentColor` so it follows the button's text color. */}
          <svg
            width='10'
            height='10'
            viewBox='0 0 10 10'
            fill='none'
            stroke='currentColor'
            strokeWidth='1.5'
            strokeLinecap='round'
            strokeLinejoin='round'
            aria-hidden='true'
          >
            <path d='M2 4l3 3 3-3' />
          </svg>
        </span>
      </Button>
      {/* Dev-mode logout: reuse the production LogoutButton so the SSO
          clear-cookie + clear-localStorage + redirect-to-/auth flow runs
          uniformly. P1-3a originally rendered a disabled placeholder here
          because real auth wasn't wired yet. */}
      <LogoutButton />
      {open ? (
        <div
          role='listbox'
          aria-label='切换用户'
          className='border-border bg-surface absolute right-0 top-full z-20 mt-1 w-60 overflow-hidden rounded-lg border shadow-[0px_5px_8px_0px_rgba(0,0,0,0.05),0px_8px_20px_0px_rgba(0,0,0,0.1)]'
        >
          {opts.map((opt) => {
            const selected = opt.value === currentUser;
            const optionClass = [
              'cursor-pointer px-3 py-2 text-body-sm',
              // SGTP §9.2 dropdown panel: default text `#353D50`, hover bg `#F2F3F7`.
              // Selected uses `#FFFAF5` bg + `#FF9233` text (primary).
              selected
                ? 'bg-[#FFFAF5] text-primary'
                : 'hover:bg-table-head-background text-[#353D50]',
            ].join(' ');
            return (
              <button
                key={opt.value}
                type='button'
                role='option'
                aria-selected={selected}
                onClick={() => handleSelect(opt.value)}
                className={`block w-full text-left ${optionClass}`}
                disabled={busy}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      ) : null}
      {error ? (
        <span role='alert' className='text-caption text-error ml-2'>
          {error}
        </span>
      ) : null}
    </div>
  );
}
