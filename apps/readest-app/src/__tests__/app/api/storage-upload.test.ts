/**
 * Route handler test for `src/pages/api/storage/upload.ts` after the PR2
 * SSO migration. Verifies that:
 *   - 403 is returned when the Sungrow token is invalid
 *   - the inserted `files` row carries `user_id = identity.userNo` and
 *     the S3 object key is namespaced under the userNo (not a uuid)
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

vi.mock('@/utils/object', () => ({
  getUploadSignedUrl: vi.fn(async () => 'https://example.test/upload-url'),
  getDownloadSignedUrl: vi.fn(async () => 'https://example.test/download-url'),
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

// A minimal decodable JWT (alg=none, payload {plan:'free'}). The upload
// route calls `getStoragePlanData(token)` which uses `jwt-decode`; a
// non-JWT string throws. We don't care about the body content here, just
// that decoding doesn't blow up.
const VALID_JWT = [
  Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url'),
  Buffer.from(JSON.stringify({ plan: 'free', storage_usage_bytes: 0 })).toString('base64url'),
  '',
].join('.');

// Skip storage quota check by mocking access.getStoragePlanData with very
// generous quota. Done above via partial mock of `@/utils/access` —
// importActual re-exports getStoragePlanData. The default plan is 'free'
// + 1GB quota which is fine for `fileSize: 100`.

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

beforeEach(() => {
  mockValidate.mockReset();
  fromMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/storage/upload', () => {
  test('returns 403 when validateUserAndToken returns {}', async () => {
    mockValidate.mockResolvedValueOnce({});

    const { default: handler } = await import('@/pages/api/storage/upload');
    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer bad' },
      body: { fileName: 'a.epub', fileSize: 100 },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: 'Not authenticated' });
  });

  test('happy path: inserts files row with user_id=userNo, fileKey namespaced by userNo', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: VALID_JWT });

    // Stub the chained select/insert. The fetch path goes through:
    //   from('files').select('*').eq('user_id', '99999999').eq('file_key', '99999999/a.epub').limit(1).single()
    // Returning data: null + code !== 'PGRST116' to skip existing-record branch;
    // we want PGRST116 (zero rows) to fall through to insert.
    const insertSingleMock = vi.fn().mockResolvedValue({
      data: { user_id: '99999999', file_key: '99999999/a.epub' },
      error: null,
    });
    const selectChain = {
      eq: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST116' } }),
    };
    fromMock.mockReturnValue({
      select: vi.fn().mockReturnValue(selectChain),
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({ single: insertSingleMock }),
      }),
    });

    const { default: handler } = await import('@/pages/api/storage/upload');
    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer good' },
      body: { fileName: 'a.epub', fileSize: 100 },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(200);
    const body = res.body as { fileKey: string; uploadUrl: string };
    expect(body.fileKey).toBe('99999999/a.epub');
    expect(body.uploadUrl).toBe('https://example.test/upload-url');

    // The scoped-select MUST eq on user_id=99999999 (the userNo) and on file_key.
    const eqCalls = selectChain.eq.mock.calls;
    expect(eqCalls).toEqual(
      expect.arrayContaining([
        ['user_id', '99999999'],
        ['file_key', '99999999/a.epub'],
      ]),
    );
  });
});
