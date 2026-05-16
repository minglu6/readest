/**
 * Route handler tests for `src/pages/api/sync/replicas.ts` after the PR2
 * SSO migration (task `05-14-sso-identity-supabase-auth-sync-ai-stripe`).
 *
 * The route now:
 *   - validates the Sungrow access token via `validateUserAndToken`
 *   - uses `getSupabaseAdmin()` instead of a token-scoped client
 *   - applies `scopeToUser(query, ctx)` so every read includes
 *     `.eq('user_id', identity.userNo)`
 *
 * These tests mock `getSupabaseAdmin` so we can introspect the chained
 * query builder calls without standing up a real Postgres.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// Mock validateUserAndToken to control auth outcomes per-test. Doing it
// at the module level (vs vi.mock factory) lets us swap behaviour
// between tests via `mockValidate.mockResolvedValueOnce`.
const mockValidate = vi.fn();
vi.mock('@/utils/access', () => ({
  validateUserAndToken: (...args: unknown[]) => mockValidate(...args),
}));

// Mock getSupabaseAdmin so we can assert which query builder calls run.
// `buildUserContext` and `scopeToUser` keep their real implementations so
// the route's `.eq('user_id', ctx.userNo)` invocation is what we observe
// — making sure the per-user filter is actually applied.
const fromMock = vi.fn();
const rpcMock = vi.fn();
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return {
    ...actual,
    getSupabaseAdmin: () => ({ from: fromMock, rpc: rpcMock }),
  };
});

const userShim = {
  id: '99999999',
  userCode: 'zhangsan',
  userNo: '99999999',
  locale: 'zh_CN',
};

// A minimal chained-query stub so we can read off the `.eq(...)` /
// `.order(...)` calls in order. We expose a `resolve()` method instead
// of implementing `then()` directly so the route can `await query` —
// the chain terminates in `.limit(...).then(...)` only when the route
// performs an explicit await; we satisfy that by routing the terminal
// step through a wrapping Promise constructor.
interface QueryStub {
  eq: (column: string, value: string) => QueryStub;
  gt: (column: string, value: string) => QueryStub;
  order: (column: string, opts: { ascending: boolean }) => QueryStub;
  limit: (n: number) => Promise<{ data: unknown; error: unknown }>;
  calls: string[];
}

const buildQueryStub = (result: { data: unknown; error: unknown }): QueryStub => {
  const calls: string[] = [];
  const stub: QueryStub = {
    calls,
    eq(column: string, value: string) {
      calls.push(`eq:${column}=${value}`);
      return stub;
    },
    gt(column: string, value: string) {
      calls.push(`gt:${column}=${value}`);
      return stub;
    },
    order(column: string, opts: { ascending: boolean }) {
      calls.push(`order:${column}:${opts.ascending}`);
      return stub;
    },
    limit(n: number) {
      calls.push(`limit:${n}`);
      return Promise.resolve(result);
    },
  };
  return stub;
};

beforeEach(() => {
  mockValidate.mockReset();
  fromMock.mockReset();
  rpcMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const makeRequest = (
  init: {
    method?: string;
    url?: string;
    body?: unknown;
    authHeader?: string | null;
  } = {},
) => {
  const headers = new Headers();
  if (init.authHeader !== null) {
    headers.set('authorization', init.authHeader ?? 'Bearer test-token');
  }
  return new Request(init.url ?? 'http://localhost/api/sync/replicas', {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  }) as unknown as import('next/server').NextRequest;
};

describe('GET /api/sync/replicas', () => {
  test('returns 401 when auth header is missing / invalid', async () => {
    mockValidate.mockResolvedValueOnce({});
    const { GET } = await import('@/pages/api/sync/replicas');
    const res = await GET(makeRequest({ url: 'http://localhost/api/sync/replicas?kind=settings' }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toMatchObject({ error: 'Not authenticated', code: 'AUTH' });
  });

  test('happy path applies scopeToUser with the userNo filter', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    const queryStub = buildQueryStub({ data: [], error: null });
    fromMock.mockReturnValue({ select: () => queryStub });

    const { GET } = await import('@/pages/api/sync/replicas');
    const res = await GET(makeRequest({ url: 'http://localhost/api/sync/replicas?kind=settings' }));

    expect(res.status).toBe(200);
    expect(fromMock).toHaveBeenCalledWith('replicas');
    expect(queryStub.calls).toContain('eq:user_id=99999999');
    expect(queryStub.calls).toContain('eq:kind=settings');
  });
});

describe('POST /api/sync/replicas (batched pull)', () => {
  test('returns 401 when auth fails', async () => {
    mockValidate.mockResolvedValueOnce({});
    const { POST } = await import('@/pages/api/sync/replicas');
    const res = await POST(makeRequest({ method: 'POST', body: { cursors: [] } }));
    expect(res.status).toBe(401);
  });

  test('happy path scopes batched cursor queries to userNo', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    const queryStub = buildQueryStub({ data: [], error: null });
    fromMock.mockReturnValue({ select: () => queryStub });

    const { POST } = await import('@/pages/api/sync/replicas');
    const res = await POST(
      makeRequest({
        method: 'POST',
        body: { cursors: [{ kind: 'settings', since: null }] },
      }),
    );

    expect(res.status).toBe(200);
    expect(queryStub.calls).toContain('eq:user_id=99999999');
    expect(queryStub.calls).toContain('eq:kind=settings');
  });
});
