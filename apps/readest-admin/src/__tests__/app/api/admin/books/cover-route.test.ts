// @vitest-environment node
/**
 * Tests for `POST /api/admin/books/:id/cover` — the cover backfill route.
 *
 * The route re-reads an already-uploaded raw EPUB/CBZ from MinIO and extracts
 * the cover server-side (DOM-free, via `coverExtract.server`). We mock the DB
 * + storage layer so no PG / S3 is touched and assert:
 *
 *   - auth gates (401 / 403).
 *   - 404 for a missing book.
 *   - 422 for PDF (server can't render) + other unsupported formats.
 *   - happy path (EPUB): cover PUT + coverKey written + sync trigger fired.
 *   - 422 when the raw file has no extractable cover.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import type { BookWithMetadata } from '../../../../../libs/auth';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/books', () => ({
  findBookById: vi.fn(),
  setBookCoverKey: vi.fn(),
}));

vi.mock('../../../../../libs/audit', () => ({
  writeAudit: vi.fn().mockResolvedValue('audit-id'),
}));

vi.mock('../../../../../libs/storage', () => ({
  getObjectBuffer: vi.fn(),
  putObject: vi.fn().mockResolvedValue(undefined),
  coverObjectKey: (hash: string, ext: string) => `books/cover/${hash}.${ext.toLowerCase()}`,
}));

vi.mock('../../../../../libs/syncTrigger', () => ({
  triggerSyncTickAsync: vi.fn(),
  triggerCoverPropagationAsync: vi.fn(),
}));

import { findBookById, setBookCoverKey } from '../../../../../libs/books';
import { getObjectBuffer, putObject } from '../../../../../libs/storage';
import {
  triggerCoverPropagationAsync,
  triggerSyncTickAsync,
} from '../../../../../libs/syncTrigger';
import { POST } from '../../../../../app/api/admin/books/[id]/cover/route';

const findBookByIdMock = vi.mocked(findBookById);
const setBookCoverKeyMock = vi.mocked(setBookCoverKey);
const getObjectBufferMock = vi.mocked(getObjectBuffer);
const putObjectMock = vi.mocked(putObject);
const triggerSyncTickAsyncMock = vi.mocked(triggerSyncTickAsync);
const triggerCoverPropagationAsyncMock = vi.mocked(triggerCoverPropagationAsync);

function makeBook(overrides: Partial<BookWithMetadata> = {}): BookWithMetadata {
  return {
    id: 'book-1',
    hash: 'h1',
    format: 'EPUB',
    title: 'Sample',
    author: null,
    fileKey: 'books/raw/h1.epub',
    fileSize: 100,
    coverKey: null,
    uploadedAt: new Date('2026-06-02T00:00:00Z'),
    metadata: {
      bookId: 'book-1',
      category: null,
      departments: ['*'],
      secrecyLevel: 0,
      requiredRoles: null,
      description: null,
      publishedAt: null,
    },
    ...overrides,
  };
}

function makeEpubWithCover(): Buffer {
  const zip = zipSync({
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
    ),
    'content.opf': strToU8(
      '<package><manifest><item id="c" href="cover.png" media-type="image/png" properties="cover-image"/></manifest></package>',
    ),
    'cover.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  });
  return Buffer.from(zip);
}

function makeReq(opts: { user?: string } = {}) {
  const headers = new Headers();
  if (opts.user) headers.set('X-Mock-User', opts.user);
  return new Request('http://localhost/api/admin/books/book-1/cover', { method: 'POST', headers });
}

/** A multipart request carrying a client-extracted `cover` blob. */
function makeClientCoverReq(opts: { user?: string; cover: Blob; filename?: string }) {
  const headers = new Headers();
  if (opts.user) headers.set('X-Mock-User', opts.user);
  const fd = new FormData();
  fd.set('cover', opts.cover, opts.filename ?? 'cover.jpg');
  return new Request('http://localhost/api/admin/books/book-1/cover', {
    method: 'POST',
    headers,
    body: fd,
  });
}

beforeEach(() => {
  findBookByIdMock.mockResolvedValue(makeBook());
  setBookCoverKeyMock.mockImplementation(async (_db, _id, coverKey) => makeBook({ coverKey }));
  getObjectBufferMock.mockResolvedValue(makeEpubWithCover());
  putObjectMock.mockResolvedValue(undefined);
  triggerSyncTickAsyncMock.mockReturnValue(undefined);
  triggerCoverPropagationAsyncMock.mockReturnValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/admin/books/:id/cover', () => {
  it('401s without auth', async () => {
    const res = await POST(makeReq(), { params: Promise.resolve({ id: 'book-1' }) });
    expect(res.status).toBe(401);
  });

  it('403s for non-admin', async () => {
    const res = await POST(makeReq({ user: 'alice' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(403);
  });

  it('404s when the book does not exist', async () => {
    findBookByIdMock.mockResolvedValueOnce(null);
    const res = await POST(makeReq({ user: 'admin' }), { params: Promise.resolve({ id: 'x' }) });
    expect(res.status).toBe(404);
  });

  it('422s for a PDF with no client cover (server cannot render)', async () => {
    findBookByIdMock.mockResolvedValueOnce(makeBook({ format: 'PDF' }));
    const res = await POST(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { message: string };
    expect(body.message).toContain('PDF');
  });

  it('422s for an unsupported format (MOBI)', async () => {
    findBookByIdMock.mockResolvedValueOnce(makeBook({ format: 'MOBI' }));
    const res = await POST(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(422);
  });

  it('extracts + stores the cover and writes coverKey on the happy EPUB path', async () => {
    const res = await POST(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(200);
    expect(putObjectMock).toHaveBeenCalledTimes(1);
    expect(putObjectMock.mock.calls[0]![0]).toBe('books/cover/h1.png');
    expect(setBookCoverKeyMock).toHaveBeenCalledWith(
      expect.anything(),
      'book-1',
      'books/cover/h1.png',
    );
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('book-1');
    // Cover propagation runs on the book hash so already-synced rows get the URL.
    expect(triggerCoverPropagationAsyncMock).toHaveBeenCalledWith('h1');
    const body = (await res.json()) as { coverKey: string };
    expect(body.coverKey).toBe('books/cover/h1.png');
  });

  it('accepts a client-extracted cover blob for a PDF (multipart path)', async () => {
    findBookByIdMock.mockResolvedValueOnce(
      makeBook({ format: 'PDF', fileKey: 'books/raw/h1.pdf' }),
    );
    const cover = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    const res = await POST(makeClientCoverReq({ user: 'admin', cover, filename: 'cover.jpg' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(200);
    // Server-side raw read is skipped — the client supplied the cover bytes.
    expect(getObjectBufferMock).not.toHaveBeenCalled();
    expect(putObjectMock).toHaveBeenCalledTimes(1);
    expect(putObjectMock.mock.calls[0]![0]).toBe('books/cover/h1.jpg');
    expect(putObjectMock.mock.calls[0]![2]).toBe('image/jpeg');
    expect(setBookCoverKeyMock).toHaveBeenCalledWith(
      expect.anything(),
      'book-1',
      'books/cover/h1.jpg',
    );
    expect(triggerCoverPropagationAsyncMock).toHaveBeenCalledWith('h1');
  });

  it('400s when a multipart cover field is present but empty', async () => {
    const cover = new Blob([], { type: 'image/jpeg' });
    const res = await POST(makeClientCoverReq({ user: 'admin', cover }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(400);
    expect(putObjectMock).not.toHaveBeenCalled();
  });

  it('404s when the raw file is missing from storage', async () => {
    getObjectBufferMock.mockResolvedValueOnce(null);
    const res = await POST(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(404);
  });

  it('422s when the EPUB has no extractable cover', async () => {
    getObjectBufferMock.mockResolvedValueOnce(
      Buffer.from(
        zipSync({
          'META-INF/container.xml': strToU8(
            '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
          ),
          'content.opf': strToU8('<package><manifest></manifest></package>'),
        }),
      ),
    );
    const res = await POST(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(422);
  });
});
