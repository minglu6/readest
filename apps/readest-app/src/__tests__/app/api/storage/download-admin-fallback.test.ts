/**
 * Plan B P6 — admin-source binary fallback tests for
 * `src/pages/api/storage/download.ts`.
 *
 * Verifies the step 3 fallback in `processFileKeys` and the `streamFromAdmin`
 * stream-proxy path. The legacy step 1 + step 2 paths are already covered
 * implicitly by existing tests; here we lock in:
 *
 *   - env-missing → fallback skipped, original 404 preserved
 *   - admin probe HEAD 200 + supabase books row → sentinel set
 *   - admin probe HEAD 200 + NO supabase books row → still 404 (auth gate)
 *   - admin probe HEAD 404 → still 404
 *   - single GET with sentinel → handler proxies the body and forwards headers
 *   - admin GET 502 → handler returns 502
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

const getDownloadSignedUrlMock = vi.fn(
  async (_k: string, _ttl: number) => 'https://example.test/legacy-download',
);
vi.mock('@/utils/object', () => ({
  getDownloadSignedUrl: (k: string, ttl: number) => getDownloadSignedUrlMock(k, ttl),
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

const HASH = 'abc123hash';
const FILE_KEY = `99999999/Readest/Books/${HASH}/My Book.epub`;

interface FakeRes {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  ended: boolean;
  writes: Buffer[];
  status: (code: number) => FakeRes;
  json: (body: unknown) => FakeRes;
  setHeader: (k: string, v: string) => void;
  write: (chunk: Buffer) => boolean;
  end: () => void;
}

const buildRes = (): FakeRes => {
  const res: FakeRes = {
    statusCode: 200,
    body: undefined,
    headers: {},
    ended: false,
    writes: [],
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    write(chunk) {
      this.writes.push(chunk);
      return true;
    },
    end() {
      this.ended = true;
    },
  };
  return res;
};

/**
 * Build a chainable Supabase stub for `processFileKeys` that:
 *   - resolves the step 1 `from('files').select(...).eq(...).eq(...).in(...).is(...)`
 *     query to the supplied `filesRows`
 *   - resolves the step 2 `from('files').select(...).eq(...).in(...).is(...)`
 *     fallback query to the supplied `fallbackFilesRows`
 *   - resolves the step 3 `from('books').select(...).eq(...).eq(...).is(...).maybeSingle()`
 *     permission query to the supplied `booksRow`
 */
function setupSupabase(opts: {
  filesRows: Array<{ user_id: string; file_key: string; book_hash: string }>;
  fallbackFilesRows?: Array<{ user_id: string; file_key: string; book_hash: string }>;
  booksRow: { user_id: string; book_hash: string } | null;
}) {
  fromMock.mockImplementation((table: string) => {
    if (table === 'files') {
      // Two distinct selects: step 1 (.in('file_key', ...)) and step 2
      // (.in('book_hash', ...)). Each one resolves with a thenable so the
      // chain ends with the rows.
      let calls = 0;
      const select = vi.fn().mockImplementation(() => {
        calls += 1;
        const thenable = {
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          is: vi.fn().mockImplementation(() => {
            return calls === 1
              ? Promise.resolve({ data: opts.filesRows, error: null })
              : Promise.resolve({ data: opts.fallbackFilesRows ?? [], error: null });
          }),
        };
        return thenable;
      });
      return { select };
    }
    if (table === 'books') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnThis(),
          is: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: opts.booksRow,
            error: null,
          }),
        }),
      };
    }
    throw new Error(`unexpected table ${table}`);
  });
}

beforeEach(() => {
  mockValidate.mockReset();
  fromMock.mockReset();
  getDownloadSignedUrlMock.mockClear();
  delete process.env['ADMIN_API_BASE_URL'];
  delete process.env['CRON_SECRET'];
  vi.unstubAllGlobals();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GET /api/storage/download — P6 admin source fallback', () => {
  test('G. env missing → step 3 skipped, original 404 preserved', async () => {
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    setupSupabase({ filesRows: [], booksRow: null });
    // Spy on fetch to ensure no probe was made
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'GET',
      url: `/api/storage/download?fileKey=${encodeURIComponent(FILE_KEY)}`,
      headers: { authorization: 'Bearer good' },
      query: { fileKey: FILE_KEY },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('H. env set + supabase books row alive + admin HEAD 200 → JSON { downloadUrl: admin-stream URL with signed token }', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    setupSupabase({
      filesRows: [],
      booksRow: { user_id: '99999999', book_hash: HASH },
    });

    // download.ts no longer streams binary itself — it only HEAD-probes admin
    // to detect existence, then mints an HMAC-signed admin-stream URL that the
    // client follows directly. The actual S3-pipe path lives in
    // /api/storage/admin-stream and is exercised by admin-stream.test.ts.
    const fetchSpy = vi
      .fn()
      .mockImplementation(async (_url: string, init?: { method?: string }) => {
        const method = init?.method ?? 'GET';
        if (method === 'HEAD') {
          return new Response(null, { status: 200, headers: { 'Content-Length': '3' } });
        }
        throw new Error('handler should not GET admin binary directly');
      });
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'GET',
      url: `/api/storage/download?fileKey=${encodeURIComponent(FILE_KEY)}`,
      headers: { authorization: 'Bearer good', host: 'app.test', 'x-forwarded-proto': 'https' },
      query: { fileKey: FILE_KEY },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(200);
    const body = res.body as { downloadUrl: string };
    expect(body.downloadUrl).toMatch(
      new RegExp(
        `^https://app\\.test/api/storage/admin-stream\\?fileKey=${encodeURIComponent(
          FILE_KEY,
        ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}&t=\\d+\\.[0-9a-f]{64}$`,
      ),
    );

    // HEAD probe carried bearer + admin URL
    const headCall = fetchSpy.mock.calls.find(
      (c) => (c[1] as { method?: string })?.method === 'HEAD',
    );
    expect(headCall).toBeDefined();
    expect(headCall![0]).toBe(
      `http://admin.test/api/admin/binary?hash=${encodeURIComponent(HASH)}`,
    );
    expect((headCall![1] as { headers: Record<string, string> }).headers['Authorization']).toBe(
      'Bearer s3cret',
    );
  });

  test('I. env set + supabase books NO row (user lacks permission) + admin HEAD 200 → 404 (sentinel not set)', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    setupSupabase({
      filesRows: [],
      booksRow: null, // user is not the owner
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'GET',
      url: `/api/storage/download?fileKey=${encodeURIComponent(FILE_KEY)}`,
      headers: { authorization: 'Bearer good' },
      query: { fileKey: FILE_KEY },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(404);
    // Admin probe must NOT be issued for an unauthorized user — otherwise
    // we'd leak existence info via timing or audit logs.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('J. env set + supabase books row alive + admin HEAD 404 → 404 (sentinel not set)', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    setupSupabase({
      filesRows: [],
      booksRow: { user_id: '99999999', book_hash: HASH },
    });

    const fetchSpy = vi.fn().mockImplementation(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'GET',
      url: `/api/storage/download?fileKey=${encodeURIComponent(FILE_KEY)}`,
      headers: { authorization: 'Bearer good' },
      query: { fileKey: FILE_KEY },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(404);
    // The HEAD probe should have happened (book row was alive)
    expect(fetchSpy).toHaveBeenCalledWith(
      `http://admin.test/api/admin/binary?hash=${encodeURIComponent(HASH)}`,
      expect.objectContaining({ method: 'HEAD' }),
    );
  });

  // K and L (admin GET 502/404 → handler 502/404) moved to admin-stream.test.ts.
  // download.ts only HEAD-probes; the actual stream + 5xx mapping lives in the
  // dedicated /api/storage/admin-stream endpoint.

  test('B4a. cover.png key is NOT resolved via admin RAW fallback → 404, no probe', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    // Book row is alive (user owns it) and admin would HEAD-200, but a cover
    // request must still 404 here — streaming the raw book into the local cover
    // file would produce a fake non-image "cover" that hides the real
    // /api/storage/cover URL.
    setupSupabase({
      filesRows: [],
      booksRow: { user_id: '99999999', book_hash: HASH },
    });
    const fetchSpy = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const coverKey = `99999999/Readest/Books/${HASH}/cover.png`;
    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'GET',
      url: `/api/storage/download?fileKey=${encodeURIComponent(coverKey)}`,
      headers: { authorization: 'Bearer good' },
      query: { fileKey: coverKey },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(404);
    // No admin probe for cover keys — the cover proxy serves covers instead.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('POST /api/storage/download — bulk path P6 sentinel rewriting', () => {
  test('M. bulk POST rewrites sentinel into self-referencing user-app URL', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    mockValidate.mockResolvedValueOnce({ user: userShim, token: 'tok' });
    setupSupabase({
      filesRows: [],
      booksRow: { user_id: '99999999', book_hash: HASH },
    });

    const fetchSpy = vi.fn().mockImplementation(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/download');
    const req = {
      method: 'POST',
      headers: { authorization: 'Bearer good', host: 'app.test', 'x-forwarded-proto': 'https' },
      body: { fileKeys: [FILE_KEY] },
    } as unknown as Parameters<typeof handler>[0];
    const res = buildRes();
    await handler(req, res as unknown as Parameters<typeof handler>[1]);

    expect(res.statusCode).toBe(200);
    const body = res.body as { downloadUrls: Record<string, string> };
    expect(body.downloadUrls[FILE_KEY]).toMatch(
      new RegExp(
        `^https://app\\.test/api/storage/admin-stream\\?fileKey=${encodeURIComponent(
          FILE_KEY,
        ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}&t=\\d+\\.[0-9a-f]{64}$`,
      ),
    );
  });
});
