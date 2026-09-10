import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

vi.mock('@/hooks/useTheme', () => ({
  useTheme: () => {},
}));

const routerStub = { push: vi.fn(), replace: vi.fn(), back: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => routerStub,
  useSearchParams: () => new URLSearchParams(globalThis.window?.location.search ?? ''),
}));

const beginLoginMock = vi.fn();
vi.mock('@/libs/auth', () => ({
  getAuthProvider: () => ({
    id: 'sungrow',
    restoreSession: vi.fn(),
    beginLogin: beginLoginMock,
    persistSession: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
  }),
  __resetAuthProviderForTests: vi.fn(),
}));

import AuthPage from '@/app/auth/page';

afterEach(() => {
  cleanup();
  routerStub.push.mockReset();
  routerStub.replace.mockReset();
  routerStub.back.mockReset();
  beginLoginMock.mockReset();
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/auth');
  }
});

describe('AuthPage (Sungrow SSO)', () => {
  test('auto-starts SSO beginLogin on mount and shows redirecting copy', async () => {
    beginLoginMock.mockResolvedValue(undefined);
    render(<AuthPage />);

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledTimes(1);
    });
    expect(beginLoginMock).toHaveBeenCalledWith('/');
    expect(screen.getByText(/Redirecting to the iSungrow SSO portal/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /iSungrow/i })).toBeNull();
  });

  test('passes the "next" query param to beginLogin when present', async () => {
    beginLoginMock.mockResolvedValue(undefined);
    window.history.replaceState({}, '', '/auth?next=%2Flibrary');
    render(<AuthPage />);

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledWith('/library');
    });
  });

  test('passes the "redirect" query param to beginLogin when present', async () => {
    beginLoginMock.mockResolvedValue(undefined);
    window.history.replaceState({}, '', '/auth?redirect=%2Fleaderboard');
    render(<AuthPage />);

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledWith('/leaderboard');
    });
  });

  test('on beginLogin failure, shows the error and a retry button', async () => {
    beginLoginMock.mockRejectedValue(new Error('missing SSO env'));
    render(<AuthPage />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByText('missing SSO env')).toBeTruthy();

    beginLoginMock.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: /iSungrow/i }));

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledTimes(2);
    });
  });
});
