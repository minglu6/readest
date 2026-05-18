/**
 * Unit tests for `<UserSwitcher />` — the AdminLayout top-bar dropdown that
 * writes the `mock-user` cookie via `POST /api/admin/mock-user`.
 *
 * What we verify:
 * - Renders the current user code.
 * - Click opens the dropdown listbox; choosing a different option fires a
 *   POST with the userCode JSON body.
 * - Clicking the currently-active option ALSO fires a POST. This is the
 *   fallback-bug regression: AdminLayout defaults `currentUser` to `'admin'`
 *   when no cookie exists, so the "click my own option" path must still
 *   write the cookie. See PRD
 *   `.trellis/tasks/05-18-admin-userswitcher-fallback-bug-...`.
 * - 4xx response surfaces an inline alert.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import UserSwitcher from '../../components/UserSwitcher';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function stubFetch(response: { ok: boolean; status: number; body?: unknown }) {
  const fn = vi.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status,
    json: async () => response.body ?? {},
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('<UserSwitcher />', () => {
  it('shows the current user', () => {
    render(<UserSwitcher currentUser='admin' />);
    expect(screen.getByText('admin')).toBeTruthy();
  });

  it('renders the dropdown roster sourced from listMockUsersForUI()', () => {
    // Regression: the option labels MUST come from `libs/auth.ts` (mock user
    // roster) + `libs/business.ts` (department + secrecy labels). If anyone
    // inlines a hardcoded label here again, this test fails because the
    // labels would drift from the canonical glossary.
    render(<UserSwitcher currentUser='admin' />);
    fireEvent.click(screen.getByRole('button', { name: /admin/ }));
    // admin → 全公司 / 核心 (departments = ['*'], maxSecrecy = 3)
    expect(screen.getByRole('option', { name: /admin（全公司 \/ 核心）/ })).toBeTruthy();
    // alice → 人力资源 / 一般 (departments = ['HR'], maxSecrecy = 1)
    expect(screen.getByRole('option', { name: /alice（人力资源 \/ 一般）/ })).toBeTruthy();
    // bob → 工程部 / 重要 (departments = ['ENG'], maxSecrecy = 2)
    expect(screen.getByRole('option', { name: /bob（工程部 \/ 重要）/ })).toBeTruthy();
  });

  it('opens the dropdown on click', () => {
    render(<UserSwitcher currentUser='admin' />);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /admin/ }));
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('POSTs to /api/admin/mock-user with the selected userCode', async () => {
    const fetchSpy = stubFetch({ ok: true, status: 200, body: { userCode: 'alice' } });
    // Reload is invoked on success — stub it out so jsdom doesn't crash.
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { reload: reloadSpy, href: '/' },
    });

    render(<UserSwitcher currentUser='admin' />);
    fireEvent.click(screen.getByRole('button', { name: /admin/ }));
    fireEvent.click(screen.getByRole('option', { name: /alice/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/mock-user');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ userCode: 'alice' });
    await waitFor(() => expect(reloadSpy).toHaveBeenCalled());
  });

  it('POSTs even when the user picks the currently-active option (fallback-bug regression)', async () => {
    // Regression for the P1-3a follow-up bug: AdminLayout defaults the prop
    // `currentUser` to `'admin'` when no `mock-user` cookie is present, so a
    // first-time visitor clicking the displayed `admin` option must STILL
    // POST to write the cookie. Early-return on `next === currentUser` is
    // forbidden because it makes the fallback sticky.
    const fetchSpy = stubFetch({ ok: true, status: 200, body: { userCode: 'admin' } });
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { reload: reloadSpy, href: '/' },
    });

    render(<UserSwitcher currentUser='admin' />);
    fireEvent.click(screen.getByRole('button', { name: /admin/ }));
    fireEvent.click(screen.getByRole('option', { name: /admin/ }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/admin/mock-user');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ userCode: 'admin' });
    await waitFor(() => expect(reloadSpy).toHaveBeenCalled());
  });

  it('surfaces an alert when the API returns a 4xx', async () => {
    stubFetch({ ok: false, status: 400, body: { message: 'Unknown mock user' } });
    render(<UserSwitcher currentUser='admin' />);
    fireEvent.click(screen.getByRole('button', { name: /admin/ }));
    fireEvent.click(screen.getByRole('option', { name: /alice/ }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('Unknown mock user'),
    );
  });
});
