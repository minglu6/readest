/**
 * Tests for `GET|HEAD /api/admin/binary?hash=<hash>` — P6 binary bridge.
 *
 * Strategy: stub `getDb` so we don't need a real Postgres pool, and stub
 * `@/libs/storage.getObjectStream` so we don't need a live S3 client. Each
 * test toggles `CRON_SECRET` to drive the configured / unconfigured branch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db/client', () => ({
  getDb: vi.fn(),
}));

vi.mock('@/libs/storage', () => ({
  getObjectStream: vi.fn(),
}));

vi.mock('@/libs/syncLogger', () => ({
  logSyncEvent: vi.fn(),
}));

import { getDb } from '@/db/client';
import { getObjectStream } from '@/libs/storage';
import { logSyncEvent } from '@/libs/syncLogger';
import { GET, HEAD } from '@/app/api/admin/binary/route';

const getDbMock = vi.mocked(getDb);
const getObjectStreamMock = vi.mocked(getObjectStream);
const logSyncEventMock = vi.mocked(logSyncEvent);

// Build a chainable drizzle-style `select(...).from(...).where(...).limit(...)`
// that resolves to the supplied rows. Mirrors `lookupBookByHash`.
function buildSelectChain(
  rows: Array<{ fileKey: string; fileSize: number; format: string; coverKey?: string | null }>,
) {
  const limitMock = vi.fn().mockResolvedValue(rows.map((r) => ({ coverKey: null, ...r })));
  const whereMock = vi.fn().mockReturnValue({ limit: limitMock });
  const fromMock = vi.fn().mockReturnValue({ where: whereMock });
  const selectMock = vi.fn().mockReturnValue({ from: fromMock });
  return {
    db: { select: selectMock } as unknown as ReturnType<typeof getDb>['db'],
    pool: {} as ReturnType<typeof getDb>['pool'],
  };
}

function makeReq(
  init: {
    method?: 'GET' | 'HEAD';
    headers?: Record<string, string>;
    hash?: string;
    kind?: 'raw' | 'cover';
  } = {},
): Request {
  const params = new URLSearchParams();
  if (init.hash) params.set('hash', init.hash);
  if (init.kind) params.set('kind', init.kind);
  const qs = params.toString();
  const url = qs ? `http://localhost/api/admin/binary?${qs}` : 'http://localhost/api/admin/binary';
  return new Request(url, {
    method: init.method ?? 'GET',
    headers: new Headers(init.headers ?? {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env['CRON_SECRET'];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env['CRON_SECRET'];
});

describe('GET|HEAD /api/admin/binary', () => {
  it('A. returns 500 when CRON_SECRET env is not configured', async () => {
    const res = await GET(makeReq({ hash: 'abc' }) as unknown as Parameters<typeof GET>[0]);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/CRON_SECRET/);
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('B. returns 401 when bearer token is missing or wrong', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    const res1 = await GET(makeReq({ hash: 'abc' }) as unknown as Parameters<typeof GET>[0]);
    expect(res1.status).toBe(401);

    const res2 = await GET(
      makeReq({
        hash: 'abc',
        headers: { authorization: 'Bearer wrong-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res2.status).toBe(401);

    const res3 = await HEAD(
      makeReq({ method: 'HEAD', hash: 'abc' }) as unknown as Parameters<typeof HEAD>[0],
    );
    expect(res3.status).toBe(401);

    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('C. returns 400 when hash query is missing', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    const res = await GET(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof GET
      >[0],
    );
    expect(res.status).toBe(400);

    const headRes = await HEAD(
      makeReq({
        method: 'HEAD',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof HEAD>[0],
    );
    expect(headRes.status).toBe(400);

    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('D. returns 404 when hash is not present in admin books', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(buildSelectChain([]));

    const res = await GET(
      makeReq({
        hash: 'missing-hash',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res.status).toBe(404);
    expect(getObjectStreamMock).not.toHaveBeenCalled();
    expect(logSyncEventMock).toHaveBeenCalledWith(
      'warn',
      'adminBinaryNotFound',
      expect.objectContaining({ hash: 'missing-hash', method: 'GET' }),
    );

    const headRes = await HEAD(
      makeReq({
        method: 'HEAD',
        hash: 'missing-hash',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof HEAD>[0],
    );
    expect(headRes.status).toBe(404);
  });

  it('E. GET streams the body and sets Content-Length, Content-Disposition with format ext', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([{ fileKey: 'books/raw/h1.epub', fileSize: 12345, format: 'EPUB' }]),
    );
    const fakeStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
    getObjectStreamMock.mockResolvedValueOnce({ body: fakeStream, contentLength: 12345 });

    const res = await GET(
      makeReq({
        hash: 'h1',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    expect(res.headers.get('content-length')).toBe('12345');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="h1.epub"');
    expect(getObjectStreamMock).toHaveBeenCalledWith('books/raw/h1.epub');

    // Body is the stream we provided — reading it confirms passthrough.
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    expect(value).toEqual(new Uint8Array([1, 2, 3]));

    expect(logSyncEventMock).toHaveBeenCalledWith(
      'info',
      'adminBinaryServed',
      expect.objectContaining({ hash: 'h1' }),
    );
  });

  it('E2. HEAD returns 200 with Content-Length and no body', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([{ fileKey: 'books/raw/h2.pdf', fileSize: 999, format: 'PDF' }]),
    );

    const res = await HEAD(
      makeReq({
        method: 'HEAD',
        hash: 'h2',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof HEAD>[0],
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-length')).toBe('999');
    expect(getObjectStreamMock).not.toHaveBeenCalled();
  });

  it('F. returns 502 when S3 getObjectStream throws', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([{ fileKey: 'books/raw/h3.epub', fileSize: 10, format: 'EPUB' }]),
    );
    getObjectStreamMock.mockRejectedValueOnce(new Error('s3 boom'));

    const res = await GET(
      makeReq({
        hash: 'h3',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res.status).toBe(502);
    expect(logSyncEventMock).toHaveBeenCalledWith(
      'error',
      'adminBinaryS3Failed',
      expect.objectContaining({ hash: 'h3' }),
    );
  });

  it('F2. returns 502 when getObjectStream resolves to null (body missing)', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([{ fileKey: 'books/raw/h4.epub', fileSize: 10, format: 'EPUB' }]),
    );
    getObjectStreamMock.mockResolvedValueOnce(null);

    const res = await GET(
      makeReq({
        hash: 'h4',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res.status).toBe(502);
  });

  // ---- kind=cover (Epic A3) ----------------------------------------------

  it('G. GET kind=cover streams the cover with an image content-type from the key ext', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([
        {
          fileKey: 'books/raw/h5.pdf',
          fileSize: 100,
          format: 'PDF',
          coverKey: 'books/cover/h5.jpg',
        },
      ]),
    );
    const fakeStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([9, 8, 7]));
        controller.close();
      },
    });
    getObjectStreamMock.mockResolvedValueOnce({ body: fakeStream, contentLength: 3 });

    const res = await GET(
      makeReq({
        hash: 'h5',
        kind: 'cover',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('content-length')).toBe('3');
    // It streams the COVER key, not the raw file key.
    expect(getObjectStreamMock).toHaveBeenCalledWith('books/cover/h5.jpg');
    expect(logSyncEventMock).toHaveBeenCalledWith(
      'info',
      'adminCoverServed',
      expect.objectContaining({ hash: 'h5' }),
    );
  });

  it('G2. GET kind=cover derives image/png from a .png cover key', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([
        {
          fileKey: 'books/raw/h6.epub',
          fileSize: 100,
          format: 'EPUB',
          coverKey: 'books/cover/h6.png',
        },
      ]),
    );
    const fakeStream = new ReadableStream({
      start(controller) {
        controller.close();
      },
    });
    getObjectStreamMock.mockResolvedValueOnce({ body: fakeStream, contentLength: undefined });

    const res = await GET(
      makeReq({
        hash: 'h6',
        kind: 'cover',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('content-length')).toBeNull();
  });

  it('G3. GET kind=cover returns 404 when the book has no cover key', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([
        { fileKey: 'books/raw/h7.pdf', fileSize: 100, format: 'PDF', coverKey: null },
      ]),
    );

    const res = await GET(
      makeReq({
        hash: 'h7',
        kind: 'cover',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res.status).toBe(404);
    expect(getObjectStreamMock).not.toHaveBeenCalled();
    expect(logSyncEventMock).toHaveBeenCalledWith(
      'warn',
      'adminCoverNotFound',
      expect.objectContaining({ hash: 'h7', method: 'GET' }),
    );
  });

  it('G4. HEAD kind=cover returns 200 + content-type when a cover exists, 404 otherwise', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockReturnValue(
      buildSelectChain([
        {
          fileKey: 'books/raw/h8.epub',
          fileSize: 100,
          format: 'EPUB',
          coverKey: 'books/cover/h8.webp',
        },
      ]),
    );

    const ok = await HEAD(
      makeReq({
        method: 'HEAD',
        hash: 'h8',
        kind: 'cover',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof HEAD>[0],
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');

    getDbMock.mockReturnValue(
      buildSelectChain([
        { fileKey: 'books/raw/h9.pdf', fileSize: 100, format: 'PDF', coverKey: null },
      ]),
    );
    const missing = await HEAD(
      makeReq({
        method: 'HEAD',
        hash: 'h9',
        kind: 'cover',
        headers: { authorization: 'Bearer right-secret' },
      }) as unknown as Parameters<typeof HEAD>[0],
    );
    expect(missing.status).toBe(404);
  });
});
