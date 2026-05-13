import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const SERVER_ENV = {
  SUNGROW_SSO_BASE_URL: 'https://sso-sit.sungrow.cn',
  SUNGROW_SSO_CLIENT_ID: 'test-client-id',
  SUNGROW_SSO_CLIENT_SECRET: 'super-secret',
  SUNGROW_SSO_REDIRECT_URI: 'http://localhost:8081/auth/callback',
} as const;

const setEnv = (overrides: Partial<Record<keyof typeof SERVER_ENV, string | undefined>> = {}) => {
  for (const key of Object.keys(SERVER_ENV) as Array<keyof typeof SERVER_ENV>) {
    const override = overrides[key];
    if (override === undefined && !(key in overrides)) {
      process.env[key] = SERVER_ENV[key];
    } else if (override === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = override;
    }
  }
};

const clearEnv = (): void => {
  for (const key of Object.keys(SERVER_ENV)) {
    delete process.env[key];
  }
};

let fetchSpy: ReturnType<typeof vi.spyOn>;

const tokenResponse = {
  access_token: 'access-2',
  refresh_token: 'refresh-2',
  expires_in: 3600,
};

const jwtResponse = {
  userCode: 'zhangsan',
  userNo: '99999999',
  locale: 'en',
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const makeRequest = (body: unknown): Request =>
  new Request('http://localhost/api/auth/sungrow/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  setEnv();
  fetchSpy = vi.spyOn(globalThis, 'fetch') as ReturnType<typeof vi.spyOn>;
});

afterEach(() => {
  fetchSpy.mockRestore();
  vi.restoreAllMocks();
  clearEnv();
});

describe('POST /api/auth/sungrow/refresh', () => {
  test('returns 500 sso_misconfigured when env missing', async () => {
    setEnv({ SUNGROW_SSO_BASE_URL: undefined });

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'r' }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('sso_misconfigured');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns 400 when refreshToken missing', async () => {
    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('missing_refresh_token');
  });

  test('returns 400 when body is not valid JSON', async () => {
    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(
      new Request('http://localhost/api/auth/sungrow/refresh', {
        method: 'POST',
        body: '{',
      }),
    );
    expect(res.status).toBe(400);
  });

  test('happy path: re-issues tokens and re-fetches identity', async () => {
    fetchSpy
      .mockResolvedValueOnce(jsonResponse(tokenResponse))
      .mockResolvedValueOnce(jsonResponse(jwtResponse));

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'old-refresh' }));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.accessToken).toBe('access-2');
    expect(payload.refreshToken).toBe('refresh-2');
    expect(payload.identity.userCode).toBe('zhangsan');
    expect(payload.identity.locale).toBe('en');

    // Verify upstream call uses grant_type=refresh_token
    const tokenCall = fetchSpy.mock.calls[0]!;
    const tokenUrl = new URL(tokenCall[0] as string);
    expect(tokenUrl.searchParams.get('grant_type')).toBe('refresh_token');
    expect(tokenUrl.searchParams.get('refresh_token')).toBe('old-refresh');
    expect(tokenUrl.searchParams.get('client_secret')).toBe('super-secret');

    // Response must not echo client_secret
    expect(JSON.stringify(payload)).not.toContain('super-secret');
  });

  test('upstream 401 → respond 401 refresh_rejected', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ error: 'invalid_grant' }, 401));

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'expired' }));
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('refresh_rejected');
  });

  test('upstream 400 → respond 401 refresh_rejected', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ error: 'invalid_request' }, 400));

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'bad' }));
    expect(res.status).toBe(401);
  });

  test('upstream 500 → respond 502 sso_upstream', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ error: 'oops' }, 500));

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'r' }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('sso_upstream');
  });

  test('parseJwt malformed → 502 sso_upstream', async () => {
    fetchSpy
      .mockResolvedValueOnce(jsonResponse(tokenResponse))
      .mockResolvedValueOnce(jsonResponse({ wrong: 'shape' }));

    const { POST } = await import('@/app/api/auth/sungrow/refresh/route');
    const res = await POST(makeRequest({ refreshToken: 'r' }));
    expect(res.status).toBe(502);
  });
});
