/**
 * Route handler test for `src/pages/api/storage/delete.ts`. Verifies the
 * idempotent contract: deleting a fileKey that has no `files` row for the
 * current user returns 200 (not 404), matching S3 DeleteObject semantics
 * and silencing false-positive console.error in the client.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mockValidate = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return {
    ...actual,
    validateUserAndToken: (...args: unknown[]) => mockValidate(...args),
  };
});

const fromMock = vi.fn();
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return {
    ...actual,
    getSupabaseAdmin: () => ({ from: fromMock }),
  };
});

const deleteObjectMock = vi.fn(async (_key: string) => undefined);
vi.mock('@/utils/object', () => ({
  deleteObject: (key: string) => deleteObjectMock(key),
}));

vi.mock('@/utils/cors', () => ({
  runMiddleware: vi.fn(async () => undefined),
  corsAllMethods: vi.fn(),
}));

const userShim = {
  id: '99999999',
  userCode: 'zhangsan',
  userNo: '99999999',
  locale: 'zh_CN',
};

interface FakeRes {
  statusCode: number;
  body: unknown;
  status: (code: number) => FakeRes;
  json: (body: unknown) => FakeRes;
  setHeader: () => void;
}

const buildRes = (): FakeRes => {
  const res: FakeRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader() {},
  };
  return res;
};

// Build a chainable supabase-stub that resolves `.single()` to the given
// fixture. Mirrors the call site:
//   from('files').select(...).eq(...).eq(...).limit(1).single()
const buildSelectChain = (single: { data: unknown; error: unknown }) => ({
  eq: vi.fn().mockReturnThis(),
  limit: vi.fn().mockReturnThis(),
  single: vi.fn().mockResolvedValue(single),
});

beforeEach(() => {
  mockValidate.mockReset();
  fromMock.mockReset();
  deleteObjectMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DELETE /api/storage/delete', () => {
  test('returns 403 when token is invalid', async () => {
    mockValidate.mockResolvedValueOnce({});

    const { default: handler } = await import('@/pages/api/storage/delete');
    const req = {
      method: 'DELETE',
      headers: { authorization: 'Bearer bad' },
      query: { fileKey: '99999999/books/foo.epub' },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Not authenticated' });
  });

  test('returns 405 on non-DELETE method', async () => {
    const { default: handler } = await import('@/pages/api/storage/delete');
    const req = {
      method: 'GET',
      headers: {},
      query: {},
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(405);
  });

  test('returns 400 when fileKey is missing', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });

    const { default: handler } = await import('@/pages/api/storage/delete');
    const req = {
      method: 'DELETE',
      headers: { authorization: 'Bearer good' },
      query: {},
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(400);
  });

  test('returns 200 (idempotent) when files row does not exist for the user', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });

    // PGRST116 = "Results contain 0 rows" (PostgREST). The route's previous
    // behavior was to surface this as 404; the new contract is 200.
    const selectChain = buildSelectChain({
      data: null,
      error: { code: 'PGRST116', message: 'no rows' },
    });
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue(selectChain),
    });

    const { default: handler } = await import('@/pages/api/storage/delete');
    const req = {
      method: 'DELETE',
      headers: { authorization: 'Bearer good' },
      query: { fileKey: '99999999/books/never-uploaded.png' },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(200);
    // Crucially: do NOT call S3 deleteObject when there's nothing recorded.
    expect(deleteObjectMock).not.toHaveBeenCalled();
  });

  test('happy path: deletes S3 object + DB row when fileKey exists for the user', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });

    const selectChain = buildSelectChain({
      data: { user_id: '99999999', id: 'row-123' },
      error: null,
    });
    const deleteEqMock = vi.fn().mockResolvedValue({ error: null });
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue(selectChain),
      delete: vi.fn().mockReturnValue({ eq: deleteEqMock }),
    });

    const { default: handler } = await import('@/pages/api/storage/delete');
    const req = {
      method: 'DELETE',
      headers: { authorization: 'Bearer good' },
      query: { fileKey: '99999999/books/foo.epub' },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(200);
    expect(deleteObjectMock).toHaveBeenCalledWith('99999999/books/foo.epub');
    expect(deleteEqMock).toHaveBeenCalledWith('id', 'row-123');
  });
});
