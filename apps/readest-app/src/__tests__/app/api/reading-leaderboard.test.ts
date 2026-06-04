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
// `.from('user_registry').select('departments').eq('user_no', x).maybeSingle()`
// — the dept-scope viewer-department lookup. maybeSingleMock resolves the row.
const maybeSingleMock = vi.fn();
const fromMock = vi.fn(() => ({
  select: vi.fn(() => ({
    eq: vi.fn(() => ({
      maybeSingle: maybeSingleMock,
    })),
  })),
}));
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return { ...actual, getSupabaseAdmin: () => ({ rpc: rpcMock, from: fromMock }) };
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

// Default weekly-compare row reused across the scope=all tests.
const DEFAULT_COMPARE = [{ this_week_ms: '0', prev_week_ms: '0' }];

// rpc() is awaited per-call; map by function name so call order doesn't matter
// (the route fires board/self/compare via Promise.all). `compare` defaults to
// a zero row so existing scope=all tests don't have to thread it through.
const mockRpc = (board: unknown, self: unknown, compare: unknown = DEFAULT_COMPARE) => {
  rpcMock.mockImplementation((fn: string) => {
    if (fn === 'reading_leaderboard' || fn === 'reading_leaderboard_dept')
      return Promise.resolve({ data: board, error: null });
    if (fn === 'reading_user_rank' || fn === 'reading_user_rank_dept')
      return Promise.resolve({ data: self, error: null });
    if (fn === 'reading_user_weekly_compare')
      return Promise.resolve({ data: compare, error: null });
    return Promise.resolve({ data: null, error: null });
  });
};

beforeEach(() => {
  verifyMock.mockReset();
  rpcMock.mockReset();
  maybeSingleMock.mockReset();
  fromMock.mockClear();
  // Default: viewer has no registry row (only matters for scope=dept tests).
  maybeSingleMock.mockResolvedValue({ data: null, error: null });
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
    // scope=all is the default; no dept lookup, no department.
    expect(body.scope).toBe('all');
    expect(body.department).toBeNull();
    expect(body.availableDepartments).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
    expect(body.entries).toEqual([
      { rank: 1, userId: 'mock-tester-001', name: 'tester', totalMs: 7_200_000, booksCount: 2 },
      { rank: 2, userId: '10041885', name: '10****85', totalMs: 3_600_000, booksCount: 1 },
    ]);
    expect(body.self).toEqual({ rank: 1, totalMs: 7_200_000, booksCount: 2 });
    expect(body.selfCompare).toEqual({ thisWeekMs: 0, prevWeekMs: 0 });

    // Weekly board passes a non-null since cutoff; the global RPCs are invoked.
    const boardCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard')!;
    expect(typeof (boardCall[1] as { p_since: string | null }).p_since).toBe('string');
    const selfCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_user_rank')!;
    expect((selfCall[1] as { p_user_id: string }).p_user_id).toBe('mock-tester-001');
    // Weekly compare is always called with both window cutoffs.
    const compareCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_user_weekly_compare')!;
    const compareArgs = compareCall[1] as { p_this_since: string; p_prev_since: string };
    expect(typeof compareArgs.p_this_since).toBe('string');
    expect(typeof compareArgs.p_prev_since).toBe('string');
    // prev window starts strictly before the this window.
    expect(new Date(compareArgs.p_prev_since).getTime()).toBeLessThan(
      new Date(compareArgs.p_this_since).getTime(),
    );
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

  test('selfCompare is transparently passed through from the compare RPC', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    mockRpc(
      [],
      [{ user_id: 'mock-tester-001', total_ms: '0', books_count: '0', rank: '1' }],
      [{ this_week_ms: '5400000', prev_week_ms: '3600000' }],
    );

    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=week'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.selfCompare).toEqual({ thisWeekMs: 5_400_000, prevWeekMs: 3_600_000 });
  });

  test('selfCompare defaults to zeros when the compare RPC returns no row', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    mockRpc([], [], []);

    const { GET } = await import('@/pages/api/reading-leaderboard');
    const res = await GET(makeRequest('/api/reading-leaderboard?period=week'));
    const body = await res.json();
    expect(body.selfCompare).toEqual({ thisWeekMs: 0, prevWeekMs: 0 });
  });

  describe('scope=dept', () => {
    test('uses the _dept RPCs ranked within the viewer first department', async () => {
      verifyMock.mockResolvedValueOnce(identity);
      maybeSingleMock.mockResolvedValueOnce({ data: { departments: ['ENG', 'HR'] }, error: null });
      mockRpc(
        [
          {
            user_id: 'mock-tester-001',
            total_ms: '3600000',
            books_count: '1',
            user_code: 'tester',
            rank: '1',
          },
        ],
        [{ user_id: 'mock-tester-001', total_ms: '3600000', books_count: '1', rank: '1' }],
      );

      const { GET } = await import('@/pages/api/reading-leaderboard');
      const res = await GET(makeRequest('/api/reading-leaderboard?period=week&scope=dept'));
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.scope).toBe('dept');
      // No department param given -> defaults to the first department.
      expect(body.department).toBe('ENG');
      expect(body.availableDepartments).toEqual(['ENG', 'HR']);
      expect(body.entries).toEqual([
        { rank: 1, userId: 'mock-tester-001', name: 'tester', totalMs: 3_600_000, booksCount: 1 },
      ]);
      expect(body.self).toEqual({ rank: 1, totalMs: 3_600_000, booksCount: 1 });

      // The dept RPCs are used (not the global ones), with the resolved dept.
      const boardCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard_dept')!;
      expect((boardCall[1] as { p_department: string }).p_department).toBe('ENG');
      expect(rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard')).toBeUndefined();
      const selfCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_user_rank_dept')!;
      expect((selfCall[1] as { p_department: string }).p_department).toBe('ENG');
    });

    test('honours an explicit department only when the viewer belongs to it', async () => {
      verifyMock.mockResolvedValueOnce(identity);
      maybeSingleMock.mockResolvedValueOnce({ data: { departments: ['ENG', 'HR'] }, error: null });
      mockRpc([], []);

      const { GET } = await import('@/pages/api/reading-leaderboard');
      const res = await GET(
        makeRequest('/api/reading-leaderboard?period=week&scope=dept&department=HR'),
      );
      const body = await res.json();
      expect(body.department).toBe('HR');
      const boardCall = rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard_dept')!;
      expect((boardCall[1] as { p_department: string }).p_department).toBe('HR');
    });

    test('ignores a department the viewer does not belong to (falls back to first)', async () => {
      verifyMock.mockResolvedValueOnce(identity);
      maybeSingleMock.mockResolvedValueOnce({ data: { departments: ['ENG'] }, error: null });
      mockRpc([], []);

      const { GET } = await import('@/pages/api/reading-leaderboard');
      const res = await GET(
        makeRequest('/api/reading-leaderboard?period=week&scope=dept&department=SECRET'),
      );
      const body = await res.json();
      expect(body.department).toBe('ENG');
    });

    test('viewer with no department -> empty board, self=null, department=null, no board RPC', async () => {
      verifyMock.mockResolvedValueOnce(identity);
      maybeSingleMock.mockResolvedValueOnce({ data: { departments: [] }, error: null });
      mockRpc([], []);

      const { GET } = await import('@/pages/api/reading-leaderboard');
      const res = await GET(makeRequest('/api/reading-leaderboard?period=week&scope=dept'));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.department).toBeNull();
      expect(body.availableDepartments).toEqual([]);
      expect(body.entries).toEqual([]);
      expect(body.self).toBeNull();
      // No dept board RPC is issued when there's no target department.
      expect(rpcMock.mock.calls.find((c) => c[0] === 'reading_leaderboard_dept')).toBeUndefined();
      // The weekly compare is still computed.
      expect(rpcMock.mock.calls.find((c) => c[0] === 'reading_user_weekly_compare')).toBeDefined();
    });

    test('500 when the registry department lookup fails', async () => {
      verifyMock.mockResolvedValueOnce(identity);
      maybeSingleMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
      mockRpc([], []);

      const { GET } = await import('@/pages/api/reading-leaderboard');
      const res = await GET(makeRequest('/api/reading-leaderboard?period=week&scope=dept'));
      expect(res.status).toBe(500);
    });
  });
});
