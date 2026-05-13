import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor } from '@testing-library/react';

vi.mock('@/utils/supabase', () => ({
  supabase: {
    auth: {
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
      refreshSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      signOut: vi.fn().mockResolvedValue(undefined),
    },
  },
}));

vi.mock('posthog-js', () => ({
  default: { identify: vi.fn() },
}));

import { AuthProvider, useAuth } from '@/context/AuthContext';
import { __resetAuthProviderForTests } from '@/libs/auth';
import { buildMockSession } from '@/libs/auth/MockAuthProvider';

describe('AuthContext memoization', () => {
  beforeEach(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
  });

  test('returns the same context value reference when parent re-renders without state change', () => {
    const captured: ReturnType<typeof useAuth>[] = [];

    function Probe() {
      const value = useAuth();
      captured.push(value);
      return null;
    }

    function Wrapper({ tick }: { tick: number }) {
      // The tick prop forces a parent re-render but does not change AuthProvider state
      return (
        <AuthProvider>
          <span data-tick={tick} />
          <Probe />
        </AuthProvider>
      );
    }

    const { rerender } = render(<Wrapper tick={0} />);
    act(() => {
      rerender(<Wrapper tick={1} />);
    });
    act(() => {
      rerender(<Wrapper tick={2} />);
    });

    // Probe captures one value per render. We expect at least 3 captures.
    expect(captured.length).toBeGreaterThanOrEqual(3);

    // The first capture happens during initial mount (state may settle async),
    // but subsequent captures from parent-only re-renders should reuse the same
    // memoized context value reference. If login/logout/refresh are not stable
    // (no useCallback), useMemo's deps change every render and produce a fresh
    // object each time — this assertion catches that regression.
    const firstStable = captured[captured.length - 2]!;
    const secondStable = captured[captured.length - 1]!;
    expect(secondStable).toBe(firstStable);
  });

  test('login/logout/refresh callbacks are stable across re-renders', () => {
    const captured: ReturnType<typeof useAuth>[] = [];

    function Probe() {
      const value = useAuth();
      captured.push(value);
      return null;
    }

    function Wrapper({ tick }: { tick: number }) {
      return (
        <AuthProvider>
          <span data-tick={tick} />
          <Probe />
        </AuthProvider>
      );
    }

    const { rerender } = render(<Wrapper tick={0} />);
    act(() => {
      rerender(<Wrapper tick={1} />);
    });

    const last = captured[captured.length - 1]!;
    const prev = captured[captured.length - 2]!;
    expect(last.login).toBe(prev.login);
    expect(last.logout).toBe(prev.logout);
    expect(last.refresh).toBe(prev.refresh);
  });
});

describe('AuthContext with Mock provider', () => {
  const originalEnv = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];

  beforeEach(() => {
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    __resetAuthProviderForTests();
    if (typeof window !== 'undefined') {
      window.localStorage.clear();
    }
  });

  afterEach(() => {
    cleanup();
    if (originalEnv === undefined) {
      delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
    } else {
      process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = originalEnv;
    }
    __resetAuthProviderForTests();
  });

  test('useAuth().user exposes Identity fields (userCode / userNo / locale)', async () => {
    const session = buildMockSession({
      userCode: 'zhangsan',
      userNo: '99999999',
      locale: 'zh_CN',
    });
    window.localStorage.setItem('token', session.tokens.accessToken);
    window.localStorage.setItem('refresh_token', session.tokens.refreshToken);
    window.localStorage.setItem('user', JSON.stringify(session.identity));

    const captured: ReturnType<typeof useAuth>[] = [];
    function Probe() {
      captured.push(useAuth());
      return null;
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await waitFor(() => {
      const latest = captured[captured.length - 1]!;
      expect(latest.user?.userCode).toBe('zhangsan');
    });
    const latest = captured[captured.length - 1]!;
    expect(latest.user?.userNo).toBe('99999999');
    expect(latest.user?.locale).toBe('zh_CN');
    expect(latest.user?.id).toBe('zhangsan');
    expect(latest.token).toBe(session.tokens.accessToken);
  });

  test('logout clears identity, token, and localStorage', async () => {
    const session = buildMockSession({ userCode: 'u', userNo: '1' });
    window.localStorage.setItem('token', session.tokens.accessToken);
    window.localStorage.setItem('refresh_token', session.tokens.refreshToken);
    window.localStorage.setItem('user', JSON.stringify(session.identity));

    const captured: ReturnType<typeof useAuth>[] = [];
    function Probe() {
      captured.push(useAuth());
      return null;
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(captured[captured.length - 1]!.user?.userCode).toBe('u');
    });

    await act(async () => {
      await captured[captured.length - 1]!.logout();
    });

    const after = captured[captured.length - 1]!;
    expect(after.user).toBeNull();
    expect(after.token).toBeNull();
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();
  });

  test('login updates context and localStorage', async () => {
    const captured: ReturnType<typeof useAuth>[] = [];
    function Probe() {
      captured.push(useAuth());
      return null;
    }
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    );

    const session = buildMockSession({ userCode: 'lisi', userNo: '12345678' });
    act(() => {
      captured[captured.length - 1]!.login(session.tokens.accessToken, session.identity);
    });

    const latest = captured[captured.length - 1]!;
    expect(latest.user?.userCode).toBe('lisi');
    expect(latest.token).toBe(session.tokens.accessToken);
    expect(window.localStorage.getItem('token')).toBe(session.tokens.accessToken);
  });
});
