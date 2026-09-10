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
   * Contract (updated for AuthPage auto-SSO):
   *
   *   - Local storage (token / refresh_token / user) MUST be cleared
   *     synchronously regardless of `active`.
   *   - With `active=true`, navigate to SSO `/uaa/logout` via
   *     `window.location.assign` so the IdP session cookie is dropped.
   *     Returns `true` when that navigation started.
   *   - With `active=false`, clear storage only — no IdP redirect
   *     (token-refresh-driven invalidation path, SSO doc §2.6).
   */
  test('active=true clears storage and redirects to SSO logout → authorize', async () => {
    seedSession();

    const provider = new SungrowSSOProvider();
    const redirected = await provider.logout({ active: true });

    expect(redirected).toBe(true);
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('refresh_token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();

    expect(assignSpy).toHaveBeenCalledTimes(1);
    const assigned = String(assignSpy.mock.calls[0]![0]);
    const url = new URL(assigned);
    expect(url.origin + url.pathname).toBe('https://sso-sit.sungrow.cn/uaa/logout');
    const referer = url.searchParams.get('Referer');
    expect(referer).toBeTruthy();
    const authorizeUrl = new URL(referer!);
    expect(authorizeUrl.origin + authorizeUrl.pathname).toBe(
      'https://sso-sit.sungrow.cn/uaa/oauth/authorize',
    );
    expect(authorizeUrl.searchParams.get('client_id')).toBeTruthy();
    expect(authorizeUrl.searchParams.get('state')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();

    // OAuth state seeded for the post-logout authorize hop.
    const raw = window.sessionStorage.getItem('sungrow_oauth_state');
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as { state: string; returnTo: string };
    expect(parsed.state).toBe(authorizeUrl.searchParams.get('state'));
    expect(parsed.returnTo).toBe('/');
  });

  test('active=true: missing base URL clears storage and returns false (no redirect)', async () => {
    seedSession();
    const prev = process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];
    delete process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];

    const provider = new SungrowSSOProvider();
    const redirected = await provider.logout({ active: true });

    expect(redirected).toBe(false);
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(assignSpy).not.toHaveBeenCalled();

    process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'] = prev;
  });

  test('active=false clears storage but does NOT redirect or fetch (per SSO doc §2.6)', async () => {
    seedSession();
    const provider = new SungrowSSOProvider();
    const redirected = await provider.logout({ active: false });
    expect(redirected).toBe(false);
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
