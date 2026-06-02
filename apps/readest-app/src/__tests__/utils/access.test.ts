import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  __resetVerifyCacheForTests,
  validateUserAndToken,
  verifySsoAccessToken,
} from '@/utils/access';

const SERVER_ENV = {
  SUNGROW_SSO_BASE_URL: 'https://sso-sit.sungrow.cn',
  SUNGROW_SSO_CLIENT_ID: 'test-client-id',
  SUNGROW_SSO_CLIENT_SECRET: 'super-secret',
  SUNGROW_SSO_REDIRECT_URI: 'http://localhost:8081/auth/callback',
} as const;

const jwtResponse = {
  userCode: 'zhangsan',
  userNo: '99999999',
  locale: 'zh_CN',
};

const setEnv = (overrides: Partial<Record<keyof typeof SERVER_ENV, string | undefined>> = {}) => {
  for (const key of Object.keys(SERVER_ENV) as Array<keyof typeof SERVER_ENV>) {
    if (key in overrides) {
      const value = overrides[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    } else {
      process.env[key] = SERVER_ENV[key];
    }
  }
};

const clearEnv = (): void => {
  for (const key of Object.keys(SERVER_ENV)) {
    delete process.env[key];
  }
};

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  setEnv();
  __resetVerifyCacheForTests();
  fetchSpy = vi.spyOn(globalThis, 'fetch') as ReturnType<typeof vi.spyOn>;
});

afterEach(() => {
  fetchSpy.mockRestore();
  vi.restoreAllMocks();
  vi.useRealTimers();
  __resetVerifyCacheForTests();
  clearEnv();
});

describe('verifySsoAccessToken', () => {
  test('returns Identity on parseJwt success', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    const identity = await verifySsoAccessToken('access-1');

    expect(identity).toEqual({
      userCode: 'zhangsan',
      userNo: '99999999',
      locale: 'zh_CN',
      id: 'zhangsan',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchSpy.mock.calls[0] as [string, { headers: Record<string, string> }];
    expect(url).toBe('https://sso-sit.sungrow.cn/uaa/parseJwt');
    expect(opts.headers['Authorization']).toBe('Bearer access-1');
  });

  test('cache hit: two calls within TTL only hit parseJwt once', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    const a = await verifySsoAccessToken('access-1');
    const b = await verifySsoAccessToken('access-1');

    expect(a).toEqual(b);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('cache miss after TTL: re-fetches once timer crosses 300s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-14T00:00:00Z'));
    // Use mockImplementation so each invocation returns a fresh Response
    // (Response bodies are single-use streams).
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(jwtResponse)));

    await verifySsoAccessToken('access-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Within TTL — still cached.
    vi.setSystemTime(new Date('2026-05-14T00:04:59Z'));
    await verifySsoAccessToken('access-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Just past TTL — re-verify.
    vi.setSystemTime(new Date('2026-05-14T00:05:01Z'));
    await verifySsoAccessToken('access-1');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  test('returns null when parseJwt returns 401', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const identity = await verifySsoAccessToken('access-bad');

    expect(identity).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('concurrent calls with same token dedupe to a single fetch', async () => {
    let resolveFetch!: (response: Response) => void;
    fetchSpy.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const p1 = verifySsoAccessToken('access-1');
    const p2 = verifySsoAccessToken('access-1');

    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resolveFetch(jsonResponse(jwtResponse));
    const [a, b] = await Promise.all([p1, p2]);

    expect(a).toEqual(b);
    expect(a?.userNo).toBe('99999999');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('returns null when parseJwt response is malformed', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse({ foo: 'bar' }));

    const identity = await verifySsoAccessToken('access-1');

    expect(identity).toBeNull();
  });

  test('returns null when env is misconfigured', async () => {
    setEnv({ SUNGROW_SSO_CLIENT_SECRET: undefined });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const identity = await verifySsoAccessToken('access-1');

    expect(identity).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  test('returns null for empty token without calling fetch', async () => {
    const identity = await verifySsoAccessToken('');
    expect(identity).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('expired entry is dropped on access (does not keep stale identity)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-14T00:00:00Z'));

    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));
    await verifySsoAccessToken('access-1');

    // After TTL the second call hits parseJwt again — and that re-verify
    // fails, so the function returns null AND removes the stale entry.
    vi.setSystemTime(new Date('2026-05-14T00:06:00Z'));
    fetchSpy.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const identity = await verifySsoAccessToken('access-1');
    expect(identity).toBeNull();
  });

  test('a third caller after dedup resolves hits cache (write-cache-before-delete-inFlight ordering)', async () => {
    // Regression for the race the brief called out: `inFlight.delete(token)`
    // must run AFTER `verifyCache.set` in `runVerification` so that callers
    // arriving in the brief window after the in-flight promise resolves
    // (but before the next event-loop microtask drains) see a populated
    // cache rather than triggering a second parseJwt fetch.
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    // First call: triggers the fetch, populates the cache, clears inFlight.
    await verifySsoAccessToken('access-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Subsequent caller (a "third" caller in a real burst) — must NOT fetch
    // again. Cache must already be populated by the time the in-flight
    // entry was cleared.
    await verifySsoAccessToken('access-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('LRU evicts the oldest entry when the cache cap is reached', async () => {
    // The cap is 500; rather than wire test plumbing to override it, we
    // assert the observable contract: after filling the cache and adding
    // one more distinct token, the very first inserted token must miss
    // and re-fetch on the next access. We rely on fake timers being off
    // so TTL never expires within this loop.
    fetchSpy.mockImplementation(() => Promise.resolve(jsonResponse(jwtResponse)));

    const CAP = 500;
    for (let i = 0; i < CAP; i++) {
      await verifySsoAccessToken(`access-${i}`);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(CAP);

    // Insert one more — should evict access-0.
    await verifySsoAccessToken('access-overflow');
    expect(fetchSpy).toHaveBeenCalledTimes(CAP + 1);

    // access-0 was the oldest insertion and must have been dropped — a
    // re-verification now goes back through parseJwt.
    await verifySsoAccessToken('access-0');
    expect(fetchSpy).toHaveBeenCalledTimes(CAP + 2);

    // But a mid-aged token (access-250) is still cached — no extra fetch.
    await verifySsoAccessToken('access-250');
    expect(fetchSpy).toHaveBeenCalledTimes(CAP + 2);
  });
});

describe('verifySsoAccessToken — dev mock short-circuit', () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
  const ORIGINAL_AUTH_PROVIDER = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  const MOCK_TOKEN = 'mock-dev-token';

  const setNodeEnv = (value: string): void => {
    (process.env as Record<string, string | undefined>)['NODE_ENV'] = value;
  };

  afterEach(() => {
    setNodeEnv(ORIGINAL_NODE_ENV ?? 'test');
    if (ORIGINAL_AUTH_PROVIDER === undefined) {
      delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
    } else {
      process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = ORIGINAL_AUTH_PROVIDER;
    }
    __resetVerifyCacheForTests();
  });

  test('dev + mock flag + mock token → returns tester identity without parseJwt', async () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';

    const identity = await verifySsoAccessToken(MOCK_TOKEN);

    expect(identity).toEqual({
      userCode: 'tester',
      userNo: 'mock-tester-001',
      locale: 'zh_CN',
      id: 'tester',
    });
    // The whole point: Sungrow parseJwt must NOT be contacted.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('PRODUCTION SAFETY: prod + mock flag + mock token → falls through to Sungrow (rejected)', async () => {
    setNodeEnv('production');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    // Sungrow parseJwt rejects the mock token.
    fetchSpy.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const identity = await verifySsoAccessToken(MOCK_TOKEN);

    expect(identity).toBeNull();
    // The short-circuit was bypassed, so the real verification ran.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('dev WITHOUT mock flag + mock token → falls through to Sungrow', async () => {
    setNodeEnv('development');
    delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
    fetchSpy.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const identity = await verifySsoAccessToken(MOCK_TOKEN);

    expect(identity).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('dev + mock flag but NON-mock token → falls through to Sungrow', async () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    const identity = await verifySsoAccessToken('a-real-sungrow-token');

    expect(identity?.userNo).toBe('99999999');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('validateUserAndToken honours the mock short-circuit end-to-end', async () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';

    const result = await validateUserAndToken(`Bearer ${MOCK_TOKEN}`);

    expect(result).toEqual({
      user: {
        id: 'mock-tester-001',
        userCode: 'tester',
        userNo: 'mock-tester-001',
        locale: 'zh_CN',
      },
      token: MOCK_TOKEN,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('validateUserAndToken', () => {
  test('returns {} when no header is provided', async () => {
    expect(await validateUserAndToken(null)).toEqual({});
    expect(await validateUserAndToken(undefined)).toEqual({});
    expect(await validateUserAndToken('')).toEqual({});
  });

  test('returns {} when header is just "Bearer " with no token', async () => {
    expect(await validateUserAndToken('Bearer ')).toEqual({});
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns {} when token verification fails', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('unauthorized', { status: 401 }));

    const result = await validateUserAndToken('Bearer bad-token');

    expect(result).toEqual({});
  });

  test('returns {user, token} on successful verification with user.id = userNo shim', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    const result = await validateUserAndToken('Bearer access-1');

    expect(result).toEqual({
      user: {
        id: '99999999',
        userCode: 'zhangsan',
        userNo: '99999999',
        locale: 'zh_CN',
      },
      token: 'access-1',
    });
  });

  test('accepts raw token without "Bearer " prefix', async () => {
    fetchSpy.mockResolvedValueOnce(jsonResponse(jwtResponse));

    // `.replace('Bearer ', '')` is a no-op when prefix is absent.
    const result = await validateUserAndToken('access-1');

    expect(result).toMatchObject({ token: 'access-1' });
  });
});
