/**
 * `SungrowSSOProvider` browser-side tests.
 *
 * jsdom gives us `window.localStorage` + `window.sessionStorage` + a writable
 * `window.location` mock, which is enough to exercise the `beginLogin`
 * authorize-URL shape and the CSRF guard inside `handleSungrowCallback`.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SungrowSSOProvider, handleSungrowCallback } from '@/libs/auth/SungrowSSOProvider';

const ENV = {
  baseUrl: 'https://sso-sit.sungrow.cn',
  clientId: 'ai-admin-client-id',
  redirectUri: 'http://10.14.4.114:3001/auth/callback',
};

const writeCookie = (value: string): void => {
  Object.getOwnPropertyDescriptor(Document.prototype, 'cookie')?.set?.call(document, value);
};

beforeEach(() => {
  // Stub Next.js NEXT_PUBLIC_ env vars — process.env writes survive across
  // the test (the original `setupFiles` doesn't clear them) so reset both
  // before each test for determinism.
  process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'] = ENV.baseUrl;
  process.env['NEXT_PUBLIC_SUNGROW_SSO_CLIENT_ID'] = ENV.clientId;
  process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'] = ENV.redirectUri;
  window.localStorage.clear();
  window.sessionStorage.clear();
  writeCookie('sso-access-token=; Max-Age=0; Path=/');
  writeCookie('sso-user=; Max-Age=0; Path=/');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SungrowSSOProvider.beginLogin', () => {
  test('writes a fresh state into sessionStorage and redirects to authorize URL', async () => {
    const assignSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { assign: assignSpy, origin: 'http://10.14.4.114:3001' } as unknown as Location,
    });

    const provider = new SungrowSSOProvider();
    await provider.beginLogin('/books');

    expect(assignSpy).toHaveBeenCalledOnce();
    const target = assignSpy.mock.calls[0]?.[0] as string;
    expect(target).toMatch(/^https:\/\/sso-sit\.sungrow\.cn\/uaa\/oauth\/authorize\?/);
    expect(target).toContain(`client_id=${encodeURIComponent(ENV.clientId)}`);
    expect(target).toContain(`redirect_uri=${encodeURIComponent(ENV.redirectUri)}`);
    expect(target).toContain('response_type=code');

    const persisted = window.sessionStorage.getItem('sungrow_oauth_state');
    expect(persisted).not.toBeNull();
    const parsed = JSON.parse(persisted!) as { state: string; returnTo: string };
    expect(parsed.returnTo).toBe('/books');
    expect(parsed.state.length).toBeGreaterThan(0);
    expect(target).toContain(`state=${parsed.state}`);
  });

  test('throws when NEXT_PUBLIC_SUNGROW_SSO_BASE_URL is missing', async () => {
    process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'] = '';
    Object.defineProperty(window, 'location', {
      configurable: true,
      writable: true,
      value: { assign: vi.fn(), origin: 'http://10.14.4.114:3001' } as unknown as Location,
    });
    const provider = new SungrowSSOProvider();
    await expect(provider.beginLogin('/books')).rejects.toThrow(/NEXT_PUBLIC_SUNGROW_SSO_BASE_URL/);
  });
});

describe('handleSungrowCallback', () => {
  test('throws on missing code', async () => {
    const params = new URLSearchParams({ state: 'state1' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/Missing OAuth code/);
  });

  test('throws on state mismatch (CSRF guard)', async () => {
    window.sessionStorage.setItem(
      'sungrow_oauth_state',
      JSON.stringify({ state: 'expected', returnTo: '/books' }),
    );
    const params = new URLSearchParams({ code: 'abc', state: 'unexpected' });
    await expect(handleSungrowCallback(params)).rejects.toThrow(/Invalid OAuth state/);
  });

  test('happy path posts to BFF, persists to storage, writes cookies, returns returnTo', async () => {
    window.sessionStorage.setItem(
      'sungrow_oauth_state',
      JSON.stringify({ state: 'good-state', returnTo: '/books' }),
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          accessToken: 'A',
          refreshToken: 'R',
          expiresAt: Date.now() + 3600 * 1000,
          identity: {
            userCode: 'lightmanlu',
            userNo: '10041885',
            locale: 'zh_CN',
            id: 'lightmanlu',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ) as Response,
    );

    const params = new URLSearchParams({ code: 'abc', state: 'good-state' });
    const { session, returnTo } = await handleSungrowCallback(params);

    expect(returnTo).toBe('/books');
    expect(session.identity.userNo).toBe('10041885');

    // localStorage write
    expect(window.localStorage.getItem('token')).toBe('A');
    expect(window.localStorage.getItem('refresh_token')).toBe('R');
    const user = window.localStorage.getItem('user');
    expect(user).toBeTruthy();
    expect(JSON.parse(user!).userCode).toBe('lightmanlu');

    // The exchange POST was made
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/auth/sungrow/exchange',
      expect.objectContaining({
        method: 'POST',
      }),
    );

    // Cookie mirror — jsdom keeps cookies in document.cookie.
    expect(document.cookie).toContain('sso-access-token=A');
    expect(document.cookie).toContain('sso-user=');

    // OAuth state was consumed so a replay would fail.
    expect(window.sessionStorage.getItem('sungrow_oauth_state')).toBeNull();
  });
});

describe('SungrowSSOProvider.refresh', () => {
  test('clears local session and cookie mirrors when BFF rejects admin authorization', async () => {
    window.localStorage.setItem('token', 'A');
    window.localStorage.setItem('refresh_token', 'R');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'former-admin', userNo: '20000000', locale: 'zh_CN' }),
    );
    writeCookie('sso-access-token=A; Path=/');
    writeCookie(
      `sso-user=${encodeURIComponent(
        JSON.stringify({ userCode: 'former-admin', userNo: '20000000', locale: 'zh_CN' }),
      )}; Path=/`,
    );
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'unauthorized_admin' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }) as Response,
    );

    const provider = new SungrowSSOProvider();
    const session = await provider.refresh();

    expect(session).toBeNull();
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('refresh_token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();
    expect(document.cookie).not.toContain('sso-access-token=');
    expect(document.cookie).not.toContain('sso-user=');
  });
});
