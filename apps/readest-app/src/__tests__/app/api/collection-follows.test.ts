/**
 * Route-handler tests for `src/pages/api/user/collection-follows.ts`
 * (task `06-04-user-booklists`, slice 1).
 *
 * Endpoint contract:
 *   GET    /api/user/collection-follows           -> { follows: string[] }
 *   POST   /api/user/collection-follows  { name } -> idempotent upsert
 *   DELETE /api/user/collection-follows  { name } -> remove follow edge
 *     - 401 when bearer token missing / invalid
 *     - 400 when collection_name is missing / blank (POST/DELETE)
 *     - 200 on success; all rows scoped to user_id = identity.userNo
 *     - 500 on supabase failure.
 *
 * Mirrors `reading-sessions.test.ts`: mocks `verifySsoAccessToken` for identity
 * and the supabase admin client's query-builder chain.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Identity } from '@/types/auth';

const verifyMock = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return { ...actual, verifySsoAccessToken: (...args: unknown[]) => verifyMock(...args) };
});

// GET: from().select().eq() resolves the rows.
// POST: from().upsert() resolves { error }.
// DELETE: from().delete().eq().eq() resolves { error }.
const selectEqMock = vi.fn();
const upsertMock = vi.fn();
const deleteEqEqMock = vi.fn();
const fromMock = vi.fn(() => ({
  select: vi.fn(() => ({ eq: selectEqMock })),
  upsert: upsertMock,
  delete: vi.fn(() => ({ eq: vi.fn(() => ({ eq: deleteEqEqMock })) })),
}));
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return { ...actual, getSupabaseAdmin: () => ({ from: fromMock }) };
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

const makeRequest = (
  method: 'GET' | 'POST' | 'DELETE',
  body: unknown,
  init: { authHeader?: string | null } = {},
) => {
  const headers = new Headers();
  if (init.authHeader !== null) {
    headers.set('authorization', init.authHeader ?? 'Bearer mock-dev-token');
  }
  return new Request('http://localhost/api/user/collection-follows', {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }) as unknown as import('next/server').NextRequest;
};

beforeEach(() => {
  verifyMock.mockReset();
  selectEqMock.mockReset();
  upsertMock.mockReset();
  deleteEqEqMock.mockReset();
  fromMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/user/collection-follows', () => {
  test('401 when no bearer token is provided', async () => {
    const { GET } = await import('@/pages/api/user/collection-follows');
    const res = await GET(makeRequest('GET', undefined, { authHeader: null }));
    expect(res.status).toBe(401);
    expect(verifyMock).not.toHaveBeenCalled();
    expect(selectEqMock).not.toHaveBeenCalled();
  });

  test('401 when verifySsoAccessToken returns null', async () => {
    verifyMock.mockResolvedValueOnce(null);
    const { GET } = await import('@/pages/api/user/collection-follows');
    const res = await GET(makeRequest('GET', undefined, { authHeader: 'Bearer bogus' }));
    expect(res.status).toBe(401);
    expect(selectEqMock).not.toHaveBeenCalled();
  });

  test('200 returns the follow names scoped to identity.userNo', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    selectEqMock.mockResolvedValueOnce({
      data: [{ collection_name: 'Editor Picks' }, { collection_name: 'New Arrivals' }],
      error: null,
    });

    const { GET } = await import('@/pages/api/user/collection-follows');
    const res = await GET(makeRequest('GET', undefined));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ follows: ['Editor Picks', 'New Arrivals'] });
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(fromMock).toHaveBeenCalledWith('user_collection_follows');
    expect(selectEqMock).toHaveBeenCalledWith('user_id', 'mock-tester-001');
  });

  test('200 with an empty list when the user follows nothing', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    selectEqMock.mockResolvedValueOnce({ data: [], error: null });
    const { GET } = await import('@/pages/api/user/collection-follows');
    const res = await GET(makeRequest('GET', undefined));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ follows: [] });
  });

  test('500 when the supabase select fails', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    selectEqMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'relation "user_collection_follows" does not exist' },
    });
    const { GET } = await import('@/pages/api/user/collection-follows');
    const res = await GET(makeRequest('GET', undefined));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: false,
      error: expect.stringContaining('user_collection_follows'),
    });
  });
});

describe('POST /api/user/collection-follows', () => {
  test('401 when no bearer token is provided', async () => {
    const { POST } = await import('@/pages/api/user/collection-follows');
    const res = await POST(makeRequest('POST', { collection_name: 'X' }, { authHeader: null }));
    expect(res.status).toBe(401);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  test('400 when collection_name is missing', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { POST } = await import('@/pages/api/user/collection-follows');
    const res = await POST(makeRequest('POST', {}));
    expect(res.status).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  test('400 when collection_name is blank whitespace', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { POST } = await import('@/pages/api/user/collection-follows');
    const res = await POST(makeRequest('POST', { collection_name: '   ' }));
    expect(res.status).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  test('200 upserts a follow scoped to identity.userNo (idempotent onConflict)', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    upsertMock.mockResolvedValueOnce({ data: null, error: null });

    const { POST } = await import('@/pages/api/user/collection-follows');
    const res = await POST(makeRequest('POST', { collection_name: '  Editor Picks  ' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, collectionName: 'Editor Picks' });
    expect(fromMock).toHaveBeenCalledWith('user_collection_follows');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    const [row, options] = upsertMock.mock.calls[0]!;
    expect(row).toEqual({ user_id: 'mock-tester-001', collection_name: 'Editor Picks' });
    expect(options).toEqual({ onConflict: 'user_id,collection_name' });
  });

  test('500 when the supabase upsert fails', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    upsertMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const { POST } = await import('@/pages/api/user/collection-follows');
    const res = await POST(makeRequest('POST', { collection_name: 'X' }));
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/user/collection-follows', () => {
  test('401 when no bearer token is provided', async () => {
    const { DELETE } = await import('@/pages/api/user/collection-follows');
    const res = await DELETE(makeRequest('DELETE', { collection_name: 'X' }, { authHeader: null }));
    expect(res.status).toBe(401);
    expect(deleteEqEqMock).not.toHaveBeenCalled();
  });

  test('400 when collection_name is missing', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { DELETE } = await import('@/pages/api/user/collection-follows');
    const res = await DELETE(makeRequest('DELETE', {}));
    expect(res.status).toBe(400);
    expect(deleteEqEqMock).not.toHaveBeenCalled();
  });

  test('200 removes the follow edge scoped to identity.userNo', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    deleteEqEqMock.mockResolvedValueOnce({ data: null, error: null });

    const { DELETE } = await import('@/pages/api/user/collection-follows');
    const res = await DELETE(makeRequest('DELETE', { collection_name: 'Editor Picks' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, collectionName: 'Editor Picks' });
    expect(fromMock).toHaveBeenCalledWith('user_collection_follows');
    expect(deleteEqEqMock).toHaveBeenCalledWith('collection_name', 'Editor Picks');
  });

  test('500 when the supabase delete fails', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    deleteEqEqMock.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    const { DELETE } = await import('@/pages/api/user/collection-follows');
    const res = await DELETE(makeRequest('DELETE', { collection_name: 'X' }));
    expect(res.status).toBe(500);
  });
});
