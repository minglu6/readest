import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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
    window.history.replaceState({}, '', '/auth');
  }
});

describe('AuthPage (Sungrow SSO)', () => {
  beforeEach(() => {
    // MockAuthProvider was deleted in PR3 cleanup; SungrowSSOProvider is the
    // only provider and the page now only renders the iSungrow button.
  });

  test('renders only the iSungrow login button (no mock form)', () => {
    render(<AuthPage />);
    expect(screen.getByRole('button', { name: /iSungrow/i })).toBeTruthy();
    expect(screen.queryByLabelText(/userCode/i)).toBeNull();
    expect(screen.queryByLabelText(/userNo/i)).toBeNull();
  });

  test('clicking the button invokes provider.beginLogin with the next path', async () => {
    render(<AuthPage />);

    fireEvent.click(screen.getByRole('button', { name: /iSungrow/i }));

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledTimes(1);
    });
    const [returnTo] = beginLoginMock.mock.calls[0]!;
    expect(returnTo).toBe('/');
  });

  test('passes the "next" query param to beginLogin when present', async () => {
    window.history.replaceState({}, '', '/auth?next=%2Flibrary');
    render(<AuthPage />);

    fireEvent.click(screen.getByRole('button', { name: /iSungrow/i }));

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledWith('/library');
    });
  });
});
