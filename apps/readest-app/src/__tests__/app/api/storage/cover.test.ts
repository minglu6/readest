/**
 * B4a — cover-image proxy tests for `src/pages/api/storage/cover.ts`.
 *
 * The route forwards `GET /api/storage/cover?hash=<hash>` to the admin binary
 * endpoint (`kind=cover`) using CRON_SECRET and pipes the image bytes back. It
 * is deliberately session-less (covers render via next/image without a Bearer
 * header). We lock in:
 *   - missing/invalid hash → 400
 *   - missing env → 502 (no fetch)
 *   - admin 200 → 200 + image bytes + Content-Type, bearer forwarded
 *   - admin 404 → 404 (passthrough)
 *   - admin 500 → 502
 *   - non-GET → 405
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@/utils/cors', () => ({
  runMiddleware: vi.fn(async () => undefined),
  corsAllMethods: vi.fn(),
}));

const HASH = 'f6dd04bcb9cf62087625edc5a38f091e6fe7edbf5cb39d612479bb332f5dbbd3';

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

const buildReq = (overrides: Partial<{ method: string; query: Record<string, unknown> }> = {}) =>
  ({
    method: overrides.method ?? 'GET',
    url: `/api/storage/cover?hash=${HASH}`,
    headers: {},
    query: overrides.query ?? { hash: HASH },
  }) as unknown as import('next').NextApiRequest;

beforeEach(() => {
  delete process.env['ADMIN_API_BASE_URL'];
  delete process.env['CRON_SECRET'];
  vi.unstubAllGlobals();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GET /api/storage/cover', () => {
  test('rejects non-GET with 405', async () => {
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq({ method: 'POST' }), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(405);
  });

  test('rejects missing hash with 400', async () => {
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq({ query: {} }), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(400);
  });

  test('rejects malformed hash with 400', async () => {
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(
      buildReq({ query: { hash: '../../etc/passwd' } }),
      res as unknown as import('next').NextApiResponse,
    );
    expect(res.statusCode).toBe(400);
  });

  test('returns 502 when admin env is not configured', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq(), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(502);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('proxies admin 200 → 200 + image bytes + content-type, forwards bearer', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]); // JPEG SOI marker
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(bytes, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length) },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq(), res as unknown as import('next').NextApiResponse);

    expect(res.statusCode).toBe(200);
    expect(res.headers['Content-Type']).toBe('image/jpeg');
    expect(res.ended).toBe(true);
    const total = Buffer.concat(res.writes);
    expect(total.length).toBe(bytes.length);
    expect(Array.from(total)).toEqual(Array.from(bytes));

    expect(fetchSpy).toHaveBeenCalledWith(
      `http://admin.test/api/admin/binary?hash=${encodeURIComponent(HASH)}&kind=cover`,
      expect.objectContaining({ headers: { Authorization: 'Bearer s3cret' } }),
    );
  });

  test('passes through admin 404', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq(), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(404);
  });

  test('maps admin 500 to 502', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq(), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(502);
  });

  test('maps fetch throw to 502', async () => {
    process.env['ADMIN_API_BASE_URL'] = 'http://admin.test';
    process.env['CRON_SECRET'] = 's3cret';
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));
    const { default: handler } = await import('@/pages/api/storage/cover');
    const res = buildRes();
    await handler(buildReq(), res as unknown as import('next').NextApiResponse);
    expect(res.statusCode).toBe(502);
  });
});
