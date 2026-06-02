/**
 * Route-handler tests for `src/pages/api/reading-leaderboard.ts` (Epic C3).
 *
 * Endpoint contract:
 *   GET /api/reading-leaderboard?period=week|all
 *     - 401 when bearer token missing / invalid
 *     - 200 with { period, entries[], self } on success; entries come from the
 *       `reading_leaderboard` RPC (real name from user_registry, masked
 *       fallback), self comes from `reading_user_rank` (present even outside
 *       the top-N; null when the viewer has no sessions).
 *     - 500 on supabase failure.
 *
 * Mocks `verifySsoAccessToken` for identity and the supabase admin client's
 * `.rpc()` (the route's only DB surface — aggregation lives in Postgres).
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Identity } from '@/types/auth';

const verifyMock = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return { ...actual, verifySsoAccessToken: (...args: unknown[]) => verifyMock(...args) };
});

const rpcMock = vi.fn();
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return { ...actual, getSupabaseAdmin: () => ({ rpc: rpcMock }) };
});

vi.mock('@/utils/cors', () => ({
  runMiddleware: vi.fn(async () => undefined),
  corsAllMethods: vi.fn(),
}));

const identity: Identity = {
  userCode: 'tester',
  userNo: 'mock-tester-001',
  locale: 'zh_CN',
  id: 'tester',
};

const makeRequest = (path: string, init: { authHeader?: string | null } = {}) => {
  const headers = new Headers();
  if (init.authHeader !== null) {
    headers.set('authorization', init.authHeader ?? 'Bearer mock-dev-token');
  }
  return new Request(`http://localhost${path}`, {
    method: 'GET',
    headers,
  }) as unknown as import('next/server').NextRequest;
};

// rpc() is awaited per-call; resolve board first, self second, in call order.
const mockRpc = (board: unknown, self: unknown) => {
  rpcMock.mockImplementation((fn: string) => {
    if (fn === 'reading_leaderboard') return Promise.resolve({ data: board, error: null });
    if (fn === 'reading_user_rank') return Promise.resolve({ data: self, error: null });
    return Promise.resolve({ data: null, error: null });
  });
};

beforeEach(() => {
  verifyMock.mockReset();
  rpcMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/reading-leaderboard', () => {
  test('401 when no bearer token is provided', async () => {
    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(
      makeRequest('/api/reading-leaderboard?period=week', { authHeader: null }),
    );
    expect(res.status).toBe(401);
    expect(verifyMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  test('401 when verifySsoAccessToken returns null', async () => {
    verifyMock.mockResolvedValueOnce(null);
    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(
      makeRequest('/api/reading-leaderboard?period=week', { authHeader: 'Bearer bogus' }),
    );
    expect(res.status).toBe(401);
    expect(rpcMock).not.toHaveBeenCalled();
  });

  test('200 maps entries (real name + masked fallback) and self rank', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    mockRpc(
      [
        {
          user_id: 'mock-tester-001',
          total_ms: '7200000',
          books_count: '2',
          user_code: 'tester',
          rank: '1',
        },
        { user_id: '10041885', total_ms: '3600000', books_count: '1', user_code: null, rank: '2' },
      ],
      [{ user_id: 'mock-tester-001', total_ms: '7200000', books_count: '2', rank: '1' }],
    );

    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=week'));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.period).toBe('week');
    expect(body.entries).toEqual([
      { rank: 1, userId: 'mock-tester-001', name: 'tester', totalMs: 7_200_000, booksCount: 2 },
      { rank: 2, userId: '10041885', name: '10****85', totalMs: 3_600_000, booksCount: 1 },
    ]);
    expect(body.self).toEqual({ rank: 1, totalMs: 7_200_000, booksCount: 2 });

    // Weekly board passes a non-null since cutoff; both RPCs are invoked.
    const boardCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard')!;
    expect(typeof (boardCall[1] as { p_since: string | null }).p_since).toBe('string');
    const selfCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_user_rank')!;
    expect((selfCall[1] as { p_user_id: string }).p_user_id).toBe('mock-tester-001');
  });

  test('200 with self=null when the viewer has no sessions; all-time passes null since', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    mockRpc([], []);

    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=all'));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.period).toBe('all');
    expect(body.entries).toEqual([]);
    expect(body.self).toBeNull();

    const boardCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard')!;
    expect((boardCall[1] as { p_since: string | null }).p_since).toBeNull();
  });

  test('defaults to the weekly board for an unknown period param', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    mockRpc([], []);
    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=bogus'));
    const body = await res.json();
    expect(body.period).toBe('week');
  });

  test('500 when the board RPC fails', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    rpcMock.mockImplementation((fn: string) => {
      if (fn === 'reading_leaderboard')
        return Promise.resolve({ data: null, error: { message: 'function does not exist' } });
      return Promise.resolve({ data: [], error: null });
    });

    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=week'));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: expect.stringContaining('function') });
  });
});
