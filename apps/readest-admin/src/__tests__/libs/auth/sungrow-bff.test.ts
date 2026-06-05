/**
 * BFF helpers — `callTokenEndpoint` / `callParseJwt` / `buildSessionResponse`.
 *
 * These were ported verbatim from `apps/readest-app/src/libs/auth/sungrow-bff.ts`
 * with no behaviour changes. We re-cover the iSungrow business-error envelope
 * path here because it was the most expensive bug to debug on the C-side and
 * any future drift between admin / C would be silent without a regression.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  buildSessionResponse,
  callParseJwt,
  callTokenEndpoint,
  type SungrowEnv,
} from '@/libs/auth/sungrow-bff';

const ENV: SungrowEnv = {
  baseUrl: 'https://sso-sit.sungrow.cn',
  clientId: 'ai-test-client-id',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://10.14.4.114:3001/auth/callback',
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
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  fetchSpy.mockRestore();
  warnSpy.mockRestore();
  errorSpy.mockRestore();
  vi.restoreAllMocks();
});

describe('callTokenEndpoint', () => {
  const params = new URLSearchParams({ grant_type: 'authorization_code', code: 'auth-code' });

  test('happy path returns the parsed tokens', async () => {
    mockFetchOnce({
      access_token: 'access-1',
      refresh_token: 'refresh-1',
      expires_in: 3600,
    });
    const result = await callTokenEndpoint(ENV, params);
    expect(result).toEqual({
      ok: true,
      tokens: { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 },
    });
  });

  test('detects the iSungrow business-error envelope (HTTP 200 + {code:"error"})', async () => {
    mockFetchOnce({ code: 'error', message: 'invalid_grant', requestid: 'req-1' });
    const result = await callTokenEndpoint(ENV, params);
    expect(result).toEqual({ ok: false, status: 502 });
    expect(warnSpy).toHaveBeenCalledOnce();
    const [msg, payload] = warnSpy.mock.calls[0] as [string, Record<string, unknown>];
    expect(msg).toContain('token endpoint upstream business error');
    expect(payload).toMatchObject({ code: 'error', message: 'invalid_grant' });
  });
});

describe('callParseJwt', () => {
  test('happy path returns the {userCode, userNo, locale} triple', async () => {
    mockFetchOnce({ userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' });
    const result = await callParseJwt(ENV, 'access-token-x');
    expect(result).toEqual({ userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('extracts the Chinese display name from the top-level `username` field', async () => {
    mockFetchOnce({ userCode: 'luming2', userNo: '10041885', locale: 'zh_CN', username: '卢明' });
    const result = await callParseJwt(ENV, 'access-token-x');
    expect(result).toEqual({
      userCode: 'luming2',
      userNo: '10041885',
      locale: 'zh_CN',
      username: '卢明',
    });
  });

  test('returns null and warns on the expired-token envelope', async () => {
    mockFetchOnce({ code: 'error', message: '此token已过期!', requestid: 'req-2' });
    const result = await callParseJwt(ENV, 'expired-token');
    expect(result).toBeNull();
    expect(warnSpy).toHaveBeenCalledOnce();
  });
});

describe('buildSessionResponse', () => {
  test('composes the wire shape with both tokens, identity and expiresAt', () => {
    const tokens = { access_token: 'a', refresh_token: 'r', expires_in: 60 };
    const identity = { userCode: 'lightmanlu', userNo: '10041885', locale: 'zh_CN' };
    const before = Date.now();
    const payload = buildSessionResponse(tokens, identity);
    const after = Date.now();
    expect(payload.accessToken).toBe('a');
    expect(payload.refreshToken).toBe('r');
    expect(payload.expiresAt).toBeGreaterThanOrEqual(before + 60 * 1000);
    expect(payload.expiresAt).toBeLessThanOrEqual(after + 60 * 1000);
    expect(payload.identity).toEqual({
      userCode: 'lightmanlu',
      userNo: '10041885',
      locale: 'zh_CN',
      id: 'lightmanlu',
    });
  });

  test('carries the Chinese display name (username) into the identity', () => {
    const tokens = { access_token: 'a', refresh_token: 'r', expires_in: 60 };
    const identity = { userCode: 'luming2', userNo: '10041885', locale: 'zh_CN', username: '卢明' };
    const payload = buildSessionResponse(tokens, identity);
    expect(payload.identity).toEqual({
      userCode: 'luming2',
      userNo: '10041885',
      locale: 'zh_CN',
      id: 'luming2',
      username: '卢明',
    });
  });
});
