import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { callParseJwt, callTokenEndpoint, type SungrowEnv } from '@/libs/auth/sungrow-bff';

const ENV: SungrowEnv = {
  baseUrl: 'https://sso-sit.sungrow.cn',
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://localhost:8081/auth/callback',
};

let fetchSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

const mockFetchOnce = (body: unknown, init?: { status?: number }): void => {
  fetchSpy.mockResolvedValueOnce(
    new Response(JSON.stringify(body), {
      status: init?.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    }) as Response,
  );
};

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch') as ReturnType<typeof vi.spyOn>;
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  fetchSpy.mockRestore();
  warnSpy.mockRestore();
  errorSpy.mockRestore();
  vi.restoreAllMocks();
});

describe('callParseJwt', () => {
  test('happy path: returns Identity and does NOT warn when payload is canonical', async () => {
    mockFetchOnce({ userCode: 'zhangsan', userNo: '99999999', locale: 'zh_CN' });
    const result = await callParseJwt(ENV, 'access-token-1');
    expect(result).toEqual({ userCode: 'zhangsan', userNo: '99999999', locale: 'zh_CN' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('extracts the Chinese display name from the top-level `username` field', async () => {
    mockFetchOnce({ userCode: 'luming2', userNo: '10041885', locale: 'zh_CN', username: '卢明' });
    const result = await callParseJwt(ENV, 'access-token-1');
    expect(result).toEqual({
      userCode: 'luming2',
      userNo: '10041885',
      locale: 'zh_CN',
      username: '卢明',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('logs structured warn for iSungrow business-error envelope (HTTP 200 + {code,message,requestid})', async () => {
    // This is the exact shape SIT returned that cost us ~5 rounds of debugging:
    //   HTTP 200 with body `{code:'error', message:'此token已过期!', requestid:'...'}`
    mockFetchOnce({ code: 'error', message: '此token已过期!', requestid: 'req-abc-123' });

    const result = await callParseJwt(ENV, 'expired-token');
    expect(result).toBeNull();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg, payload] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('parseJwt upstream business error');
    expect(payload).toEqual({
      code: 'error',
      message: '此token已过期!',
      requestid: 'req-abc-123',
    });
  });

  test('logs structured warn when 200 body lacks expected {userCode,userNo,locale}', async () => {
    mockFetchOnce({ something: 'else', other: 42 });

    const result = await callParseJwt(ENV, 'weird-token');
    expect(result).toBeNull();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg, payload] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('parseJwt returned 200 but body lacked');
    expect(payload).toEqual({ topLevelKeys: ['something', 'other'] });
  });

  test('does NOT trigger business-error branch when code is "success"', async () => {
    // A malformed-but-success-coded body should fall through to the
    // "lacked expected fields" branch, not the business-error branch.
    mockFetchOnce({ code: 'success', message: 'ok' });

    const result = await callParseJwt(ENV, 'odd-success');
    expect(result).toBeNull();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('parseJwt returned 200 but body lacked');
  });
});

describe('callTokenEndpoint', () => {
  const params = new URLSearchParams({ grant_type: 'authorization_code', code: 'auth-code' });

  test('happy path: returns tokens and does NOT warn when payload is canonical', async () => {
    mockFetchOnce({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 3600,
    });

    const result = await callTokenEndpoint(ENV, params);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.tokens.access_token).toBe('access-1');
    }
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('logs structured warn for iSungrow business-error envelope (HTTP 200 + {code,message,requestid})', async () => {
    mockFetchOnce({ code: 'error', message: '凭证无效', requestid: 'req-token-1' });

    const result = await callTokenEndpoint(ENV, params);
    expect(result.ok).toBe(false);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg, payload] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('token endpoint upstream business error');
    expect(payload).toEqual({
      code: 'error',
      message: '凭证无效',
      requestid: 'req-token-1',
    });
  });

  test('logs structured warn when 200 body lacks expected token fields', async () => {
    mockFetchOnce({ access_token: 'only-access' }); // missing refresh_token

    const result = await callTokenEndpoint(ENV, params);
    expect(result.ok).toBe(false);

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const [msg, payload] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('token endpoint returned 200 but body lacked');
    expect(payload).toEqual({ topLevelKeys: ['access_token'] });
  });
});
