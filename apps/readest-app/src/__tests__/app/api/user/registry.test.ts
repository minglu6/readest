/**
 * Route-handler tests for `src/pages/api/user/registry.ts`.
 *
 * Endpoint contract (P1 deliverable of task
 * `05-21-add-user-registry-table-and-self-report-endpoint`):
 *
 *   POST /api/user/registry
 *     - 401 when bearer token missing / invalid
 *     - 200 when valid; upserts `user_registry` row keyed on `user_no`
 *     - departments resolved from the inline `MOCK_DEPT_LOOKUP`
 *       (DEMO ONLY — production replaces with the iSungrow contacts API)
 *     - missing mock entry => departments = null (worker treats as "unknown")
 *     - supabase failure => 500 with `{ ok: false, error }`
 *
 * Mocks `verifySsoAccessToken` directly (rather than `validateUserAndToken`)
 * because the registry route only needs the identity; threading via the
 * legacy shim would test plumbing that's already covered elsewhere.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Identity } from '@/types/auth';

const verifyMock = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return {
    ...actual,
    verifySsoAccessToken: (...args: unknown[]) => verifyMock(...args),
  };
});

const upsertMock = vi.fn();
const fromMock = vi.fn(() => ({ upsert: upsertMock }));
vi.mock('@/utils/supabaseAdmin', async () => {
  const actual =
    await vi.importActual<typeof import('@/utils/supabaseAdmin')>('@/utils/supabaseAdmin');
  return {
    ...actual,
    getSupabaseAdmin: () => ({ from: fromMock }),
  };
});

vi.mock('@/utils/cors', () => ({
  runMiddleware: vi.fn(async () => undefined),
  corsAllMethods: vi.fn(),
}));

const mockUserNoWithDepts = 'mock-alice'; // matches MOCK_DEPT_LOOKUP seed below
const mockUserNoUnknown = 'mock-stranger'; // not seeded => departments=null

const identityWithDepts: Identity = {
  userCode: 'alice',
  userNo: mockUserNoWithDepts,
  locale: 'zh_CN',
  id: 'alice',
};
const identityUnknown: Identity = {
  userCode: 'stranger',
  userNo: mockUserNoUnknown,
  locale: 'zh_CN',
  id: 'stranger',
};

const makePostRequest = (init: { authHeader?: string | null } = {}) => {
  const headers = new Headers();
  if (init.authHeader !== null) {
    headers.set('authorization', init.authHeader ?? 'Bearer test-token');
  }
  return new Request('http://localhost/api/user/registry', {
    method: 'POST',
    headers,
  }) as unknown as import('next/server').NextRequest;
};

beforeEach(() => {
  verifyMock.mockReset();
  upsertMock.mockReset();
  fromMock.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/user/registry', () => {
  test('returns 401 when no bearer token is provided', async () => {
    const { POST } = await import('@/pages/api/user/registry');
    const res = await POST(makePostRequest({ authHeader: null }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false });
    // verifySsoAccessToken should never run when the header is absent.
    expect(verifyMock).not.toHaveBeenCalled();
    expect(upsertMock).not.toHaveBeenCalled();
  });

  test('returns 401 when verifySsoAccessToken returns null', async () => {
    verifyMock.mockResolvedValueOnce(null);
    const { POST } = await import('@/pages/api/user/registry');
    const res = await POST(makePostRequest({ authHeader: 'Bearer bogus' }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false });
    expect(upsertMock).not.toHaveBeenCalled();
  });

  test('returns 200 and upserts with seeded departments for a known userNo', async () => {
    verifyMock.mockResolvedValueOnce(identityWithDepts);
    upsertMock.mockResolvedValueOnce({ data: null, error: null });

    const { POST } = await import('@/pages/api/user/registry');
    const res = await POST(makePostRequest());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true,
      userNo: mockUserNoWithDepts,
      departments: ['HR'],
    });

    expect(fromMock).toHaveBeenCalledWith('user_registry');
    expect(upsertMock).toHaveBeenCalledTimes(1);
    const [payload, options] = upsertMock.mock.calls[0]!;
    expect(payload).toMatchObject({
      user_no: mockUserNoWithDepts,
      user_code: 'alice',
      departments: ['HR'],
      locale: 'zh_CN',
    });
    // `last_seen_at` is generated server-side via `new Date().toISOString()`.
    expect(typeof payload.last_seen_at).toBe('string');
    expect(Number.isFinite(Date.parse(payload.last_seen_at))).toBe(true);
    expect(options).toMatchObject({ onConflict: 'user_no' });
  });

  test('returns 200 with departments=null when userNo is not in the mock seed', async () => {
    verifyMock.mockResolvedValueOnce(identityUnknown);
    upsertMock.mockResolvedValueOnce({ data: null, error: null });

    const { POST } = await import('@/pages/api/user/registry');
    const res = await POST(makePostRequest());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: true,
      userNo: mockUserNoUnknown,
      departments: null,
    });
    const [payload] = upsertMock.mock.calls[0]!;
    expect(payload.departments).toBeNull();
  });

  test('returns 500 when supabase upsert fails', async () => {
    verifyMock.mockResolvedValueOnce(identityWithDepts);
    upsertMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'relation "user_registry" does not exist' },
    });

    const { POST } = await import('@/pages/api/user/registry');
    const res = await POST(makePostRequest());

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({
      ok: false,
      error: expect.stringContaining('user_registry'),
    });
  });
});
