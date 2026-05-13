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

const loginMock = vi.fn();
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: null,
    token: null,
    login: loginMock,
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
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

const toastDispatch = vi.fn();
vi.mock('@/utils/event', () => ({
  eventDispatcher: { dispatch: (...args: unknown[]) => toastDispatch(...args) },
}));

import AuthPage from '@/app/auth/page';

const originalEnv = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];

afterEach(() => {
  cleanup();
  routerStub.push.mockReset();
  routerStub.replace.mockReset();
  routerStub.back.mockReset();
  loginMock.mockReset();
  beginLoginMock.mockReset();
  toastDispatch.mockReset();
  if (typeof window !== 'undefined') {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/auth');
  }
  if (originalEnv === undefined) {
    delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  } else {
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = originalEnv;
  }
});

describe('AuthPage (mock provider)', () => {
  beforeEach(() => {
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
  });

  test('renders the mock login form with userCode + userNo + locale inputs', () => {
    render(<AuthPage />);
    expect(screen.getByLabelText(/userCode/i)).toBeTruthy();
    expect(screen.getByLabelText(/userNo/i)).toBeTruthy();
    expect(screen.getByLabelText(/Locale/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Sign in/i })).toBeTruthy();
  });

  test('submitting the form calls login() with an Identity built from form fields and navigates to "/"', async () => {
    render(<AuthPage />);

    fireEvent.change(screen.getByLabelText(/userCode/i), { target: { value: 'zhangsan' } });
    fireEvent.change(screen.getByLabelText(/userNo/i), { target: { value: '99999999' } });

    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(loginMock).toHaveBeenCalledTimes(1);
    });
    const [token, identity] = loginMock.mock.calls[0]!;
    expect(typeof token).toBe('string');
    expect((identity as { userCode?: string }).userCode).toBe('zhangsan');
    expect((identity as { userNo?: string }).userNo).toBe('99999999');
    expect(routerStub.push).toHaveBeenCalledWith('/');
  });

  test('redirects to the "next" query param when provided', async () => {
    window.history.replaceState({}, '', '/auth?next=%2Flibrary');
    render(<AuthPage />);

    fireEvent.change(screen.getByLabelText(/userCode/i), { target: { value: 'u' } });
    fireEvent.change(screen.getByLabelText(/userNo/i), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in/i }));

    await waitFor(() => {
      expect(routerStub.push).toHaveBeenCalledWith('/library');
    });
  });

  test('submit is disabled until userCode and userNo are filled', () => {
    render(<AuthPage />);
    const submit = screen.getByRole('button', { name: /Sign in/i }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/userCode/i), { target: { value: 'u' } });
    expect(submit.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/userNo/i), { target: { value: '1' } });
    expect(submit.disabled).toBe(false);
  });
});

describe('AuthPage (sungrow / fallback provider)', () => {
  beforeEach(() => {
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'sungrow';
  });

  test('renders the iSungrow login button and clicking it invokes provider.beginLogin', async () => {
    render(<AuthPage />);

    const btn = screen.getByRole('button', { name: /iSungrow/i });
    expect(btn).toBeTruthy();

    fireEvent.click(btn);

    await waitFor(() => {
      expect(beginLoginMock).toHaveBeenCalledTimes(1);
    });
    // beginLogin receives a returnTo URL (the next query param or "/")
    const [returnTo] = beginLoginMock.mock.calls[0]!;
    expect(typeof returnTo).toBe('string');
  });
});
