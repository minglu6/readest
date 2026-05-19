import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { SungrowSSOProvider, handleSungrowCallback } from '@/libs/auth/SungrowSSOProvider';
import type { AuthSession } from '@/types/auth';

const BASE_ENV = {
  NEXT_PUBLIC_SUNGROW_SSO_BASE_URL: 'https://sso-sit.sungrow.cn',
  NEXT_PUBLIC_SUNGROW_SSO_CLIENT_ID: 'test-client-id',
  NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI: 'http://localhost:8081/auth/callback',
} as const;

const stubEnv = (): void => {
  for (const [key, value] of Object.entries(BASE_ENV)) {
    process.env[key] = value;
  }
};

const validBffSession = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  expiresAt: Date.now() + 3600_000,
  identity: {
    userCode: 'zhangsan',
    userNo: '99999999',
    locale: 'zh_CN',
    id: 'zhangsan',
  },
};

let assignSpy: ReturnType<typeof vi.fn>;
let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stubEnv();
  window.localStorage.clear();
  window.sessionStorage.clear();

  // jsdom's `location.assign` is read-only-ish; replace the property safely.
  assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      ...window.location,
      assign: assignSpy,
      origin: 'http://localhost:8081',
    },
  });

  fetchSpy = vi.spyOn(globalThis, 'fetch') as ReturnType<typeof vi.spyOn>;
});

afterEach(() => {
  fetchSpy.mockRestore();
  vi.restoreAllMocks();
});

describe('SungrowSSOProvider.beginLogin', () => {
  test('persists random state + returnTo in sessionStorage and redirects', async () => {
    const provider = new SungrowSSOProvider();
    await provider.beginLogin('/library');

    const stored = window.sessionStorage.getItem('sungrow_oauth_state');
    expect(stored).not.toBeNull();
    const parsed = JSON.parse(stored ?? 'null') as { state: string; returnTo: string };
    expect(parsed.returnTo).toBe('/library');
    expect(parsed.state.length).toBeGreaterThan(10);

    expect(assignSpy).toHaveBeenCalledTimes(1);
    const url = new URL(assignSpy.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe('https://sso-sit.sungrow.cn/uaa/oauth/authorize');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('client_id')).toBe('test-client-id');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8081/auth/callback');
    expect(url.searchParams.get('state')).toBe(parsed.state);
  });

  test('different invocations produce different state values (randomness)', async () => {
    const provider = new SungrowSSOProvider();
    await provider.beginLogin('/');
    const first = JSON.parse(window.sessionStorage.getItem('sungrow_oauth_state') ?? 'null')
      .state as string;
    window.sessionStorage.clear();
    await provider.beginLogin('/');
    const second = JSON.parse(window.sessionStorage.getItem('sungrow_oauth_state') ?? 'null')
      .state as string;
    expect(first).not.toEqual(second);
  });
});

describe('handleSungrowCallback', () => {
  const seedState = (state: string, returnTo = '/library'): void => {
    window.sessionStorage.setItem('sungrow_oauth_state', JSON.stringify({ state, returnTo }));
  };

  const mockBffResponse = (body: unknown, init?: { status?: number }): void => {
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );
  };

  test('happy path: state matches, BFF exchange persists session and returns returnTo', async () => {
    seedState('abc123', '/library');
    mockBffResponse(validBffSession);

    const params = new URLSearchParams({ code: 'auth-code', state: 'abc123' });
    const result = await handleSungrowCallback(params);

    expect(result.session.identity.userCode).toBe('zhangsan');
    expect(result.session.tokens.accessToken).toBe('access-1');
    expect(result.returnTo).toBe('/library');
    expect(window.localStorage.getItem('token')).toBe('access-1');
    expect(window.localStorage.getItem('refresh_token')).toBe('refresh-1');
    const storedUser = JSON.parse(window.localStorage.getItem('user') ?? 'null');
    expect(storedUser?.userCode).toBe('zhangsan');
    // sessionStorage state must be consumed
    expect(window.sessionStorage.getItem('sungrow_oauth_state')).toBeNull();

    // The BFF was hit
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const call = fetchSpy.mock.calls[0]!;
    expect(call[0]).toBe('/api/auth/sungrow/exchange');
    const init = call[1] as RequestInit;
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body ?? '{}'));
    expect(body.code).toBe('auth-code');
  });

  test('throws CSRF error when sessionStorage state is missing', async () => {
    const params = new URLSearchParams({ code: 'auth-code', state: 'whatever' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/CSRF/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('throws CSRF error when state in URL does not match sessionStorage', async () => {
    seedState('expected-state', '/');
    const params = new URLSearchParams({ code: 'auth-code', state: 'attacker-state' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/CSRF/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('throws when BFF returns non-200', async () => {
    seedState('s', '/');
    mockBffResponse({ error: 'sso_upstream' }, { status: 502 });
    const params = new URLSearchParams({ code: 'auth-code', state: 's' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/sso_upstream/);
    expect(window.localStorage.getItem('token')).toBeNull();
  });

  test('throws when BFF returns malformed payload', async () => {
    seedState('s', '/');
    mockBffResponse({ accessToken: 1, refreshToken: 2 });
    const params = new URLSearchParams({ code: 'auth-code', state: 's' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/malformed/i);
  });

  test('throws when code is missing in callback URL', async () => {
    seedState('s', '/');
    const params = new URLSearchParams({ state: 's' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/code/i);
  });
});

describe('SungrowSSOProvider.refresh', () => {
  const seedSession = (): void => {
    const session: AuthSession = {
      identity: { userCode: 'zhangsan', userNo: '1', locale: 'zh_CN', id: 'zhangsan' },
      tokens: { accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: 0 },
    };
    window.localStorage.setItem('token', session.tokens.accessToken);
    window.localStorage.setItem('refresh_token', session.tokens.refreshToken);
    window.localStorage.setItem('user', JSON.stringify(session.identity));
  };

  test('happy path updates localStorage with new tokens', async () => {
    seedSession();
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(validBffSession), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );

    const provider = new SungrowSSOProvider();
    const next = await provider.refresh();
    expect(next?.tokens.accessToken).toBe('access-1');
    expect(window.localStorage.getItem('token')).toBe('access-1');
    expect(window.localStorage.getItem('refresh_token')).toBe('refresh-1');
  });

  test('returns null and clears storage on BFF 401', async () => {
    seedSession();
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'refresh_rejected' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );

    const provider = new SungrowSSOProvider();
    const next = await provider.refresh();
    expect(next).toBeNull();
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();
  });

  test('returns null when no refresh token is stored', async () => {
    const provider = new SungrowSSOProvider();
    const next = await provider.refresh();
    expect(next).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns null on network failure without touching storage', async () => {
    seedSession();
    fetchSpy.mockRejectedValueOnce(new Error('network'));

    const provider = new SungrowSSOProvider();
    const next = await provider.refresh();
    expect(next).toBeNull();
    // Network failure should NOT wipe storage (transient errors retry next tick)
    expect(window.localStorage.getItem('token')).toBe('old-access');
  });

  test('concurrent refresh() calls share a single BFF request (dedup)', async () => {
    seedSession();
    // Single BFF response — if dedup is broken the second call will fire and
    // throw because there's no second mocked response.
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(validBffSession), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );

    const provider = new SungrowSSOProvider();
    const [first, second] = await Promise.all([provider.refresh(), provider.refresh()]);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).toBe(second);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('a refresh after the previous one settles fires a new BFF request', async () => {
    seedSession();
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(validBffSession), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify(validBffSession), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );

    const provider = new SungrowSSOProvider();
    await provider.refresh();
    await provider.refresh();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('SungrowSSOProvider.logout', () => {
  const seedSession = (): void => {
    window.localStorage.setItem('token', 'a');
    window.localStorage.setItem('refresh_token', 'r');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' }),
    );
  };

  /**
   * Contract (PR2 + PR3 of 05-19-logout-clear-library-cache):
   *
   *   - Local storage (token / refresh_token / user) MUST be cleared
   *     synchronously regardless of `active`.
   *   - With `active=true`, the SSO `/uaa/logout` endpoint is hit
   *     best-effort via `fetch` (no-cors, keepalive). The call is
   *     fire-and-forget — `logout()` resolves without waiting for it.
   *   - `window.location.assign` MUST NOT be invoked. Redirect to the
   *     auth page is the caller's responsibility (`router.replace`
   *     inside `useUserActions.handleLogout`).
   *   - With `active=false`, neither the redirect nor the SSO request
   *     is made (token-refresh-driven invalidation path).
   */
  test('active=true clears storage and fires best-effort SSO /uaa/logout fetch (no redirect)', async () => {
    seedSession();
    // Mock fetch to a slow-resolving promise so we can prove the call is
    // fire-and-forget — logout() must resolve BEFORE this resolves.
    let resolveFetch: ((res: Response) => void) | null = null;
    const fetchPromise = new Promise<Response>((resolve) => {
      resolveFetch = resolve as (res: Response) => void;
    });
    fetchSpy.mockReturnValueOnce(fetchPromise as Promise<Response>);

    const provider = new SungrowSSOProvider();
    await provider.logout({ active: true });

    // Local storage cleared synchronously.
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('refresh_token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();

    // No browser redirect — that's handleLogout's job now.
    expect(assignSpy).not.toHaveBeenCalled();

    // Fetch was fired against the SSO logout endpoint with the
    // best-effort options.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrlRaw, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const url = new URL(calledUrlRaw);
    expect(url.origin + url.pathname).toBe('https://sso-sit.sungrow.cn/uaa/logout');
    expect(url.searchParams.get('Referer')).toBe('http://localhost:8081');
    expect(init?.method).toBe('GET');
    expect(init?.mode).toBe('no-cors');
    expect(init?.credentials).toBe('include');
    expect(init?.keepalive).toBe(true);

    // logout() resolved without waiting for the fetch promise.
    expect(resolveFetch).not.toBeNull();
    (resolveFetch as unknown as (res: Response) => void)(new Response(null, { status: 200 }));
  });

  test('active=true: fetch failure is swallowed and never surfaces to caller', async () => {
    seedSession();
    fetchSpy.mockRejectedValueOnce(new Error('network unreachable'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const provider = new SungrowSSOProvider();
    // Must not throw even though fetch rejects.
    await expect(provider.logout({ active: true })).resolves.toBeUndefined();
    // Local cleanup still happened.
    expect(window.localStorage.getItem('token')).toBeNull();
    // Give the microtask queue a tick to run the .catch handler.
    await Promise.resolve();
    warnSpy.mockRestore();
  });

  test('active=false clears storage but does NOT redirect or fetch (per SSO doc §2.6)', async () => {
    seedSession();
    const provider = new SungrowSSOProvider();
    await provider.logout({ active: false });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(assignSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('SungrowSSOProvider.restoreSession', () => {
  test('returns the persisted session when localStorage is populated', async () => {
    window.localStorage.setItem('token', 'a');
    window.localStorage.setItem('refresh_token', 'r');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'zhangsan', userNo: '1', locale: 'zh_CN', id: 'zhangsan' }),
    );

    const provider = new SungrowSSOProvider();
    const session = await provider.restoreSession();
    expect(session?.identity.userCode).toBe('zhangsan');
    expect(session?.tokens.accessToken).toBe('a');
  });

  test('returns null when storage is empty', async () => {
    const provider = new SungrowSSOProvider();
    const session = await provider.restoreSession();
    expect(session).toBeNull();
  });
});
