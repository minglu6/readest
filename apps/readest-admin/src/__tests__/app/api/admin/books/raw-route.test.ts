// @vitest-environment node
/**
 * Tests for `GET /api/admin/books/:id/raw` — the SUPER_ADMIN-only raw-file
 * proxy the "生成封面" batch action uses to pull book bytes into the browser
 * without exposing the CRON secret.
 *
 * We mock the DB + storage layer so no PG / S3 is touched and assert:
 *   - auth gates (401 / 403).
 *   - 404 for a missing book + a missing storage object.
 *   - happy path streams the raw bytes with an octet-stream content-type.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookWithMetadata } from '../../../../../libs/auth';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/books', () => ({
  findBookById: vi.fn(),
}));

vi.mock('../../../../../libs/storage', () => ({
  getObjectStream: vi.fn(),
}));

import { findBookById } from '../../../../../libs/books';
import { getObjectStream } from '../../../../../libs/storage';
import { GET } from '../../../../../app/api/admin/books/[id]/raw/route';

const findBookByIdMock = vi.mocked(findBookById);
const getObjectStreamMock = vi.mocked(getObjectStream);

function makeBook(overrides: Partial<BookWithMetadata> = {}): BookWithMetadata {
  return {
    id: 'book-1',
    hash: 'h1',
    format: 'PDF',
    title: 'Sample',
    author: null,
    fileKey: 'books/raw/h1.pdf',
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

function makeReq(opts: { user?: string } = {}) {
  const headers = new Headers();
  if (opts.user) headers.set('X-Mock-User', opts.user);
  return new Request('http://localhost/api/admin/books/book-1/raw', { headers });
}

function makeStream() {
  return {
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    }),
    contentLength: 3,
  };
}

beforeEach(() => {
  findBookByIdMock.mockResolvedValue(makeBook());
  getObjectStreamMock.mockResolvedValue(makeStream());
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/admin/books/:id/raw', () => {
  it('401s without auth', async () => {
    const res = await GET(makeReq(), { params: Promise.resolve({ id: 'book-1' }) });
    expect(res.status).toBe(401);
  });

  it('403s for non-admin', async () => {
    const res = await GET(makeReq({ user: 'alice' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(403);
  });

  it('404s when the book does not exist', async () => {
    findBookByIdMock.mockResolvedValueOnce(null);
    const res = await GET(makeReq({ user: 'admin' }), { params: Promise.resolve({ id: 'x' }) });
    expect(res.status).toBe(404);
  });

  it('404s when the raw object is missing from storage', async () => {
    getObjectStreamMock.mockResolvedValueOnce(null);
    const res = await GET(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(404);
  });

  it('streams the raw bytes with octet-stream content-type on the happy path', async () => {
    const res = await GET(makeReq({ user: 'admin' }), {
      params: Promise.resolve({ id: 'book-1' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream');
    expect(res.headers.get('Content-Length')).toBe('3');
    expect(getObjectStreamMock).toHaveBeenCalledWith('books/raw/h1.pdf');
  });
});
