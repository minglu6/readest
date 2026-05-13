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
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  expires_in: 3600,
};

const jwtResponse = {
  userCode: 'zhangsan',
  userNo: '99999999',
  locale: 'zh_CN',
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const makeRequest = (body: unknown): Request =>
  new Request('http://localhost/api/auth/sungrow/exchange', {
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

describe('POST /api/auth/sungrow/exchange', () => {
  test('returns 500 sso_misconfigured when any env is missing', async () => {
    setEnv({ SUNGROW_SSO_CLIENT_SECRET: undefined });

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'sso_misconfigured' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns 400 when code is missing', async () => {
    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('missing_code');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns 400 when body is not JSON', async () => {
    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(
      new Request('http://localhost/api/auth/sungrow/exchange', {
        method: 'POST',
        body: 'not-json',
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_json');
  });

  test('happy path: exchanges code → tokens → identity and never leaks client_secret', async () => {
    fetchSpy
      .mockResolvedValueOnce(jsonResponse(tokenResponse))
      .mockResolvedValueOnce(jsonResponse(jwtResponse));

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload).toEqual(
      expect.objectContaining({
        accessToken: 'access-1',
        refreshToken: 'refresh-1',
        identity: expect.objectContaining({
          userCode: 'zhangsan',
          userNo: '99999999',
          locale: 'zh_CN',
          id: 'zhangsan',
        }),
      }),
    );
    expect(payload.expiresAt).toBeGreaterThan(Date.now());

    // Body must not echo the client_secret
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('super-secret');

    // Verify the upstream `/uaa/oauth/token` call shape
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const tokenCall = fetchSpy.mock.calls[0]!;
    const tokenUrl = new URL(tokenCall[0] as string);
    expect(tokenUrl.origin + tokenUrl.pathname).toBe('https://sso-sit.sungrow.cn/uaa/oauth/token');
    expect(tokenUrl.searchParams.get('grant_type')).toBe('authorization_code');
    expect(tokenUrl.searchParams.get('client_id')).toBe('test-client-id');
    expect(tokenUrl.searchParams.get('client_secret')).toBe('super-secret');
    expect(tokenUrl.searchParams.get('code')).toBe('auth-code');
    expect(tokenUrl.searchParams.get('redirect_uri')).toBe('http://localhost:8081/auth/callback');

    const jwtCall = fetchSpy.mock.calls[1]!;
    expect(jwtCall[0]).toBe('https://sso-sit.sungrow.cn/uaa/parseJwt');
    const jwtInit = jwtCall[1] as RequestInit;
    expect((jwtInit.headers as Record<string, string>)['Authorization']).toBe('Bearer access-1');
  });

  test('returns 502 sso_upstream when token endpoint fails with 400', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ error: 'invalid_grant' }, 400));

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('sso_upstream');
  });

  test('returns 502 sso_upstream when parseJwt returns malformed payload', async () => {
    fetchSpy
      .mockResolvedValueOnce(jsonResponse(tokenResponse))
      .mockResolvedValueOnce(jsonResponse({ unexpected: 'shape' }));

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe('sso_upstream');
  });

  test('returns 502 sso_upstream when token endpoint returns malformed payload', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ access_token: 1 }));

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(502);
  });

  test('NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI is honoured as fallback for SUNGROW_SSO_REDIRECT_URI', async () => {
    setEnv({ SUNGROW_SSO_REDIRECT_URI: undefined });
    process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'] = 'http://fallback/auth/callback';

    fetchSpy
      .mockResolvedValueOnce(jsonResponse(tokenResponse))
      .mockResolvedValueOnce(jsonResponse(jwtResponse));

    const { POST } = await import('@/app/api/auth/sungrow/exchange/route');
    const res = await POST(makeRequest({ code: 'auth-code' }));
    expect(res.status).toBe(200);
    const tokenUrl = new URL(fetchSpy.mock.calls[0]![0] as string);
    expect(tokenUrl.searchParams.get('redirect_uri')).toBe('http://fallback/auth/callback');

    delete process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'];
  });
});
