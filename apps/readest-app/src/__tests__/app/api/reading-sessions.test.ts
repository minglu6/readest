/**
 * Route-handler tests for `src/pages/api/reading-sessions.ts` (Epic C2).
 *
 * Endpoint contract:
 *   POST /api/reading-sessions
 *     - 401 when bearer token missing / invalid
 *     - 400 when body is malformed (no book_hash / non-positive duration /
 *       bad started_at)
 *     - 200 when valid; inserts one `reading_sessions` row keyed on
 *       `user_id = identity.userNo`; clamps duration to the 24h max.
 *     - 500 on supabase failure.
 *
 * Mirrors `user/registry.test.ts`: mocks `verifySsoAccessToken` for identity
 * and the supabase admin client's `from().insert()` chain.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Identity } from '@/types/auth';
import { MAX_SESSION_MS } from '@/libs/readingSession';

const verifyMock = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return { ...actual, verifySsoAccessToken: (...args: unknown[]) => verifyMock(...args) };
});

const insertMock = vi.fn();
const fromMock = vi.fn(() => ({ insert: insertMock }));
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

interface BodyShape {
  book_hash?: unknown;
  meta_hash?: unknown;
  duration_ms?: unknown;
  started_at?: unknown;
  ended_at?: unknown;
  pages_read?: unknown;
}

const STARTED = 1_700_000_000_000;

const makeRequest = (
  body: BodyShape | string | null,
  init: { authHeader?: string | null } = {},
) => {
  const headers = new Headers();
  if (init.authHeader !== null) {
    headers.set('authorization', init.authHeader ?? 'Bearer mock-dev-token');
  }
  return new Request('http://localhost/api/reading-sessions', {
    method: 'POST',
    headers,
    body: body === null ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  }) as unknown as import('next/server').NextRequest;
};

const validBody = (): BodyShape => ({
  book_hash: 'book-hash-1',
  meta_hash: 'meta-hash-1',
  duration_ms: 60_000,
  started_at: new Date(STARTED).toISOString(),
  ended_at: new Date(STARTED + 60_000).toISOString(),
  pages_read: 3,
});

beforeEach(() => {
  verifyMock.mockReset();
  insertMock.mockReset();
  fromMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/reading-sessions', () => {
  test('401 when no bearer token is provided', async () => {
    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest(validBody(), { authHeader: null }));
    expect(res.status).toBe(401);
    expect(verifyMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('401 when verifySsoAccessToken returns null', async () => {
    verifyMock.mockResolvedValueOnce(null);
    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest(validBody(), { authHeader: 'Bearer bogus' }));
    expect(res.status).toBe(401);
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('400 when book_hash is missing', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { POST } = await import('@/pages/api/reading-sessions');
    const body = validBody();
    delete body.book_hash;
    const res = await POST(makeRequest(body));
    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('400 when duration_ms is non-positive', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest({ ...validBody(), duration_ms: 0 }));
    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('400 when started_at is unparseable', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest({ ...validBody(), started_at: 'not-a-date' }));
    expect(res.status).toBe(400);
    expect(insertMock).not.toHaveBeenCalled();
  });

  test('200 inserts a row scoped to identity.userNo', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    insertMock.mockResolvedValueOnce({ data: null, error: null });

    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest(validBody()));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, durationMs: 60_000 });

    expect(fromMock).toHaveBeenCalledWith('reading_sessions');
    expect(insertMock).toHaveBeenCalledTimes(1);
    const [row] = insertMock.mock.calls[0]!;
    expect(row).toMatchObject({
      user_id: 'mock-tester-001',
      book_hash: 'book-hash-1',
      meta_hash: 'meta-hash-1',
      duration_ms: 60_000,
      pages_read: 3,
    });
    expect(typeof row.started_at).toBe('string');
    expect(Number.isFinite(Date.parse(row.started_at))).toBe(true);
  });

  test('200 clamps an inflated duration to the 24h maximum (anti-abuse)', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    insertMock.mockResolvedValueOnce({ data: null, error: null });

    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest({ ...validBody(), duration_ms: MAX_SESSION_MS * 10 }));

    expect(res.status).toBe(200);
    const [row] = insertMock.mock.calls[0]!;
    expect(row.duration_ms).toBe(MAX_SESSION_MS);
  });

  test('500 when supabase insert fails', async () => {
    verifyMock.mockResolvedValueOnce(identity);
    insertMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'relation "reading_sessions" does not exist' },
    });

    const { POST } = await import('@/pages/api/reading-sessions');
    const res = await POST(makeRequest(validBody()));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: expect.stringContaining('reading_sessions') });
  });
});
