/**
 * BFF routes — `/api/auth/sungrow/{exchange,refresh,logout}`.
 *
 * We stub `globalThis.fetch` so the routes never reach the live IAM. The
 * goal is to verify our wrapper around the SSO doc §2.3–§2.5 protocol:
 *
 *  - exchange happy path → 200 with the canonical payload + Set-Cookie for
 *    the httpOnly refresh-token mirror.
 *  - refresh happy path → same shape.
 *  - refresh upstream 401 (refresh_token rejected) → our route returns 401
 *    so the frontend can drop the user to /auth.
 *  - logout → 204 with all three SSO cookies cleared (Max-Age=0).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const getUserPermissionsByUserNoMock = vi.hoisted(() => vi.fn());

vi.mock('@/libs/auth', () => ({
  getUserPermissionsByUserNo: getUserPermissionsByUserNoMock,
}));

import { POST as exchangePOST } from '../../../../app/api/auth/sungrow/exchange/route';
import { POST as refreshPOST } from '../../../../app/api/auth/sungrow/refresh/route';
import { POST as logoutPOST } from '../../../../app/api/auth/sungrow/logout/route';

const SSO_ENV = {
  base: 'https://sso-sit.sungrow.cn',
  clientId: 'ai-admin-client-id',
  secret: 'test-secret',
  redirect: 'http://10.14.4.114:3001/auth/callback',
};

let fetchSpy: ReturnType<typeof vi.spyOn>;

const mockFetchOnce = (body: unknown, init?: { status?: number }): void => {
  fetchSpy.mockResolvedValueOnce(
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    }) as Response,
  );
};

beforeEach(() => {
  process.env['SUNGROW_SSO_BASE_URL'] = SSO_ENV.base;
  process.env['SUNGROW_SSO_CLIENT_ID'] = SSO_ENV.clientId;
  process.env['SUNGROW_SSO_CLIENT_SECRET'] = SSO_ENV.secret;
  process.env['SUNGROW_SSO_REDIRECT_URI'] = SSO_ENV.redirect;
  getUserPermissionsByUserNoMock.mockReset();
  getUserPermissionsByUserNoMock.mockResolvedValue({
    userCode: 'lightmanlu',
    userNo: '10041885',
    roles: ['SUPER_ADMIN'],
    departments: ['*'],
    maxSecrecy: 3,
  });
  fetchSpy = vi.spyOn(globalThis, 'fetch') as ReturnType<typeof vi.spyOn>;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/auth/sungrow/exchange', () => {
  test('400 when body is missing the code', async () => {
    const req = new Request('http://localhost/api/auth/sungrow/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await exchangePOST(req);
    expect(res.status).toBe(400);
  });

  test('happy path returns the canonical session payload + httpOnly refresh cookie', async () => {
    // First fetch: token endpoint
    mockFetchOnce({ access_token: 'AA', refresh_token: 'RR', expires_in: 600 });
    // Second fetch: parseJwt
    mockFetchOnce({ userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' });

    const req = new Request('http://localhost/api/auth/sungrow/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-xyz' }),
    });
    const res = await exchangePOST(req);
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body['accessToken']).toBe('AA');
    expect(body['refreshToken']).toBe('RR');
    const identity = body['identity'] as Record<string, unknown>;
    expect(identity['userNo']).toBe('10041885');

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sso-refresh-token=RR');
    expect(setCookie.toLowerCase()).toContain('httponly');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
    expect(getUserPermissionsByUserNoMock).toHaveBeenCalledWith('10041885');
  });

  test('403 when SSO identity is not in admin_users and does not issue refresh cookie', async () => {
    getUserPermissionsByUserNoMock.mockResolvedValueOnce(null);
    mockFetchOnce({ access_token: 'AA', refresh_token: 'RR', expires_in: 600 });
    mockFetchOnce({ userCode: 'stranger', userNo: '99999999', locale: 'zh_CN' });

    const req = new Request('http://localhost/api/auth/sungrow/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'auth-code-xyz' }),
    });
    const res = await exchangePOST(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body['error']).toBe('unauthorized_admin');
    expect(getUserPermissionsByUserNoMock).toHaveBeenCalledWith('99999999');

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sso-refresh-token=');
    expect(setCookie.toLowerCase()).toContain('max-age=0');
    expect(setCookie).not.toContain('sso-refresh-token=RR');
  });

  test('502 when the iSungrow business-error envelope is returned (HTTP 200 + {code:"error"})', async () => {
    mockFetchOnce({ code: 'error', message: 'invalid_grant', requestid: 'req-x' });

    const req = new Request('http://localhost/api/auth/sungrow/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'wrong-code' }),
    });
    const res = await exchangePOST(req);
    expect(res.status).toBe(502);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body['error']).toBe('sso_upstream');
  });
});

describe('POST /api/auth/sungrow/refresh', () => {
  test('happy path returns the rotated session payload', async () => {
    mockFetchOnce({ access_token: 'A2', refresh_token: 'R2', expires_in: 600 });
    mockFetchOnce({ userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' });

    const req = new Request('http://localhost/api/auth/sungrow/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'OLD' }),
    });
    const res = await refreshPOST(req);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body['accessToken']).toBe('A2');
    expect(body['refreshToken']).toBe('R2');
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sso-refresh-token=R2');
  });

  test('403 when refreshed SSO identity is no longer in admin_users', async () => {
    getUserPermissionsByUserNoMock.mockResolvedValueOnce(null);
    mockFetchOnce({ access_token: 'A2', refresh_token: 'R2', expires_in: 600 });
    mockFetchOnce({ userCode: 'former-admin', userNo: '20000000', locale: 'zh_CN' });

    const req = new Request('http://localhost/api/auth/sungrow/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'OLD' }),
    });
    const res = await refreshPOST(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body['error']).toBe('unauthorized_admin');
    expect(getUserPermissionsByUserNoMock).toHaveBeenCalledWith('20000000');

    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('sso-refresh-token=');
    expect(setCookie.toLowerCase()).toContain('max-age=0');
    expect(setCookie).not.toContain('sso-refresh-token=R2');
  });

  test('401 when the upstream rejects the refresh token (4xx)', async () => {
    // The bff helper maps any 4xx token endpoint response to a top-level
    // `{ok:false, status:N}` and the route maps that to 401.
    fetchSpy.mockResolvedValueOnce(
      new Response('{"error":"invalid_grant"}', { status: 400 }) as Response,
    );
    const req = new Request('http://localhost/api/auth/sungrow/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'EXPIRED' }),
    });
    const res = await refreshPOST(req);
    expect(res.status).toBe(401);
  });

  test('400 when neither body refreshToken nor sso-refresh-token cookie is present', async () => {
    const req = new Request('http://localhost/api/auth/sungrow/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const res = await refreshPOST(req);
    expect(res.status).toBe(400);
  });

  test('falls back to sso-refresh-token cookie when body has no refreshToken', async () => {
    mockFetchOnce({ access_token: 'A3', refresh_token: 'R3', expires_in: 600 });
    mockFetchOnce({ userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' });

    const req = new Request('http://localhost/api/auth/sungrow/refresh', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'sso-refresh-token=COOKIE-REFRESH',
      },
      body: JSON.stringify({}),
    });
    const res = await refreshPOST(req);
    expect(res.status).toBe(200);
    // Verify the fetch was called with the cookie value, not the empty body.
    const fetchCall = fetchSpy.mock.calls[0]?.[0] as string | undefined;
    expect(fetchCall).toContain('refresh_token=COOKIE-REFRESH');
  });
});

describe('POST /api/auth/sungrow/logout', () => {
  test('returns 204 and clears all three SSO cookies', async () => {
    const res = await logoutPOST();
    expect(res.status).toBe(204);
    const setCookie = res.headers.get('set-cookie') ?? '';
    for (const name of ['sso-access-token', 'sso-refresh-token', 'sso-user']) {
      expect(setCookie).toContain(`${name}=`);
    }
    expect(setCookie.toLowerCase()).toContain('max-age=0');
  });
});
