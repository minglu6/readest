// @vitest-environment node
/**
 * Tests for `POST /api/admin/books` — book upload handler. Existing
 * `book-id-route.test.ts` covers PUT/DELETE on the `[id]` route; this file
 * adds POST coverage and (the P3 reason for its creation) verifies the
 * fire-and-forget sync trigger is wired in correctly.
 *
 * Strategy mirrors `book-id-route.test.ts`:
 *
 *   - `getDb` stubbed to a sentinel so the route never touches PG.
 *   - `createBookIfNew` (libs/books) mocked so we control created vs dedupe.
 *   - `objectExists` / `putObject` (libs/storage) mocked so MinIO is not hit.
 *   - `writeAudit` (libs/audit) mocked.
 *   - `triggerSyncTickAsync` (libs/syncTrigger) mocked so we can assert it
 *     was called with the right bookId AND that a rejection inside the
 *     trigger module doesn't change the HTTP status (P3 AC-4).
 *
 * What we verify:
 *
 *   - POST without auth → 401, trigger NOT called.
 *   - POST as any logged-in user (role gating removed 2026-06) → creates +
 *     fires the trigger.
 *   - POST with missing file → 400, trigger NOT called.
 *   - POST happy path (created=true) → 201 + trigger called with new book id.
 *   - POST dedupe path (created=false) → 200 + trigger still called (PRD
 *     says "safer to always trigger on POST 200/201" — the worker is
 *     idempotent so this is cheap).
 *
 * The "helper rejects but response still 201" contract is enforced inside
 * `syncTrigger.test.ts` (the helper provably never throws). The route's
 * obligation is just to call the helper and not await it — which is what
 * the happy-path test above verifies.
 */
// We pin this file to the `node` test environment (top-of-file directive)
// because the route handler calls `request.formData()`, which under jsdom is
// parsed by undici's multipart parser — and jsdom's global `File` / `FormData`
// shims do not satisfy undici's webidl checks, so under the default jsdom
// env every multipart form silently becomes empty and the route 400s with
// "Expected multipart/form-data". The node env uses the matching undici
// implementations end-to-end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookWithMetadata } from '../../libs/auth';

vi.mock('../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../libs/books', () => ({
  createBookIfNew: vi.fn(),
  listAllBooks: vi.fn(),
}));

vi.mock('../../libs/audit', async () => {
  const actual = await vi.importActual<typeof import('../../libs/audit')>('../../libs/audit');
  return {
    ...actual,
    writeAudit: vi.fn().mockResolvedValue('audit-id'),
  };
});

vi.mock('../../libs/storage', () => ({
  objectExists: vi.fn().mockResolvedValue(false),
  putObject: vi.fn().mockResolvedValue(undefined),
  rawObjectKey: (hash: string, format: string) => `books/raw/${hash}.${format.toLowerCase()}`,
  coverObjectKey: (hash: string, ext: string) => `books/cover/${hash}.${ext.toLowerCase()}`,
}));

vi.mock('../../libs/syncTrigger', () => ({
  triggerSyncTickAsync: vi.fn(),
}));

import { createBookIfNew, listAllBooks } from '../../libs/books';
import { writeAudit } from '../../libs/audit';
import { objectExists, putObject } from '../../libs/storage';
import { triggerSyncTickAsync } from '../../libs/syncTrigger';
import { GET, POST } from '../../app/api/admin/books/route';

const createBookIfNewMock = vi.mocked(createBookIfNew);
const listAllBooksMock = vi.mocked(listAllBooks);
const writeAuditMock = vi.mocked(writeAudit);
const objectExistsMock = vi.mocked(objectExists);
const putObjectMock = vi.mocked(putObject);
const triggerSyncTickAsyncMock = vi.mocked(triggerSyncTickAsync);

const sampleBook: BookWithMetadata = {
  id: 'new-book-1',
  hash: 'newhash',
  format: 'EPUB',
  title: 'Sample',
  author: 'A',
  fileKey: 'books/raw/newhash.epub',
  fileSize: 12,
  coverKey: null,
  uploadedAt: new Date('2026-05-21T00:00:00Z'),
  metadata: {
    bookId: 'new-book-1',
    category: null,
    departments: ['HR'],
    secrecyLevel: 0,
    requiredRoles: null,
    description: null,
    publishedAt: null,
  },
};

beforeEach(() => {
  createBookIfNewMock.mockResolvedValue({ created: true, book: sampleBook });
  writeAuditMock.mockResolvedValue('audit-id');
  objectExistsMock.mockResolvedValue(false);
  putObjectMock.mockResolvedValue(undefined);
  triggerSyncTickAsyncMock.mockReturnValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

/** Build a minimal multipart/form-data POST. */
function makeUploadReq(
  opts: { user?: string; filename?: string; missingFile?: boolean; cover?: Blob } = {},
) {
  const form = new FormData();
  if (!opts.missingFile) {
    form.set('file', new File([new Uint8Array([1, 2, 3, 4])], opts.filename ?? 'book.epub'));
  }
  if (opts.cover) {
    form.set('cover', opts.cover, 'cover.jpg');
  }
  form.set('title', 'Sample');
  form.set('departments', 'HR');
  const headers = new Headers();
  if (opts.user) headers.set('X-Mock-User', opts.user);
  return new Request('http://localhost/api/admin/books', {
    method: 'POST',
    headers,
    body: form,
  });
}

describe('POST /api/admin/books', () => {
  it('401s without auth + does NOT fire the sync trigger', async () => {
    const res = await POST(makeUploadReq());
    expect(res.status).toBe(401);
    expect(triggerSyncTickAsyncMock).not.toHaveBeenCalled();
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // upload. NORMAL_USER (alice) now creates (201) and fires the sync trigger.
  it('allows NORMAL_USER (alice) to upload + fires the sync trigger', async () => {
    const res = await POST(makeUploadReq({ user: 'alice' }));
    expect(res.status).toBe(201);
    expect(createBookIfNewMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('new-book-1');
  });

  it('allows CURATOR (carol) to upload + fires the sync trigger', async () => {
    const res = await POST(makeUploadReq({ user: 'carol' }));
    expect(res.status).toBe(201);
    expect(createBookIfNewMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('new-book-1');
  });

  it('400s when the file field is missing + does NOT fire the sync trigger', async () => {
    const res = await POST(makeUploadReq({ user: 'admin', missingFile: true }));
    expect(res.status).toBe(400);
    expect(triggerSyncTickAsyncMock).not.toHaveBeenCalled();
  });

  it('fires the P3 sync trigger with the new book id on a successful create (201)', async () => {
    const res = await POST(makeUploadReq({ user: 'admin' }));
    expect(res.status).toBe(201);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('new-book-1');
  });

  it('fires the sync trigger on the dedupe path too (200) — fan-out is idempotent', async () => {
    createBookIfNewMock.mockResolvedValueOnce({ created: false, book: sampleBook });
    const res = await POST(makeUploadReq({ user: 'admin' }));
    expect(res.status).toBe(200);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('new-book-1');
  });

  it('stores the cover + passes coverKey to createBookIfNew when a cover is attached', async () => {
    // The route content-addresses the cover by the file hash, so we read the
    // hash the route computed from the `createBookIfNew` call rather than
    // hard-coding it. `created:true` echoes the coverKey back onto the row so
    // the cover PUT + response body include it.
    let observedCoverKey: string | null = null;
    createBookIfNewMock.mockImplementationOnce(async (_db, input) => {
      observedCoverKey = input.coverKey ?? null;
      return { created: true, book: { ...sampleBook, coverKey: observedCoverKey } };
    });
    const cover = new Blob([new Uint8Array([9, 9, 9])], { type: 'image/jpeg' });
    const res = await POST(makeUploadReq({ user: 'admin', cover }));
    expect(res.status).toBe(201);
    // coverKey threaded into the create call (content-addressed by hash).
    expect(createBookIfNewMock).toHaveBeenCalledTimes(1);
    expect(observedCoverKey).toMatch(/^books\/cover\/[0-9a-f]{64}\.jpg$/);
    // Both the raw file + the cover object were PUT.
    const putKeys = putObjectMock.mock.calls.map((c) => c[0]);
    expect(putKeys.some((k) => k.startsWith('books/raw/'))).toBe(true);
    expect(putKeys).toContain(observedCoverKey);
    // The cover key surfaces in the response body.
    const body = (await res.json()) as { coverKey: string | null };
    expect(body.coverKey).toBe(observedCoverKey);
  });

  it('PUTs the cover on a dedupe hit that backfilled a previously-missing cover', async () => {
    let observedCoverKey: string | null = null;
    createBookIfNewMock.mockImplementationOnce(async (_db, input) => {
      observedCoverKey = input.coverKey ?? null;
      return {
        created: false,
        coverBackfilled: true,
        book: { ...sampleBook, coverKey: observedCoverKey },
      };
    });
    const cover = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
    const res = await POST(makeUploadReq({ user: 'admin', cover }));
    expect(res.status).toBe(200);
    const putKeys = putObjectMock.mock.calls.map((c) => c[0]);
    expect(putKeys).toContain(observedCoverKey);
  });

  it('uploads without a cover when none is attached (coverKey null)', async () => {
    const res = await POST(makeUploadReq({ user: 'admin' }));
    expect(res.status).toBe(201);
    expect(createBookIfNewMock.mock.calls[0]![1].coverKey).toBeNull();
    const putKeys = putObjectMock.mock.calls.map((c) => c[0]);
    expect(putKeys.every((k) => !k.startsWith('books/cover/'))).toBe(true);
  });
});

/**
 * `GET /api/admin/books` — visibility filtering. The list is open to any
 * logged-in user (role gating removed 2026-06). 2026-06 smoke-test phase: ALL
 * visibility limits were removed from `bookVisibleToUser` (neither 密级 nor
 * department gates anything), so every logged-in user — SUPER_ADMIN, CURATOR,
 * NORMAL_USER — now gets the full catalog. `listAllBooks` is mocked; the real
 * `resolveUserFromRequest` and the real `filterBooksForUser` run end-to-end.
 */
function catalogBook(
  id: string,
  secrecyLevel: 0 | 1 | 2 | 3,
  departments: string[] | null,
): BookWithMetadata {
  return {
    id,
    hash: `hash-${id}`,
    format: 'PDF',
    title: `Book ${id}`,
    author: null,
    fileKey: `books/raw/hash-${id}.pdf`,
    fileSize: 1,
    coverKey: null,
    uploadedAt: new Date(0),
    metadata: {
      bookId: id,
      category: null,
      departments,
      secrecyLevel,
      requiredRoles: null,
      description: null,
      publishedAt: null,
    },
  };
}

describe('GET /api/admin/books', () => {
  // A cross-密级, cross-department catalog. With ALL visibility gates removed,
  // every logged-in user (incl. maxSecrecy-1 alice / carol) sees all four books
  // — nothing is filtered out anymore.
  const catalog = [
    catalogBook('eng-1', 1, ['ENG']),
    catalogBook('pub-0', 0, ['*']),
    catalogBook('hr-0', 0, ['HR']),
    catalogBook('eng-2', 2, ['ENG']),
  ];

  function makeListReq(user?: string): Request {
    const headers = new Headers();
    if (user) headers.set('X-Mock-User', user);
    return new Request('http://localhost/api/admin/books', { method: 'GET', headers });
  }

  beforeEach(() => {
    listAllBooksMock.mockResolvedValue(catalog);
  });

  it('401s without auth', async () => {
    expect((await GET(makeListReq())).status).toBe(401);
  });

  // 2026-06 smoke-test phase: role gating removed (alice may list) AND ALL
  // visibility gates removed from the filter. alice (maxSecrecy 1) is NOT
  // SUPER_ADMIN so `filterBooksForUser` still runs, but it no longer drops
  // anything — eng-2 (secrecy 2) is now visible too. She gets the full catalog.
  it('NORMAL_USER (alice) lists the full catalog (all visibility gates removed)', async () => {
    const res = await GET(makeListReq('alice'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { books: Array<{ id: string }> };
    expect(body.books.map((b) => b.id)).toEqual(['eng-1', 'pub-0', 'hr-0', 'eng-2']);
  });

  it('SUPER_ADMIN (admin) gets the full unfiltered catalog', async () => {
    const res = await GET(makeListReq('admin'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { books: Array<{ id: string }> };
    expect(body.books.map((b) => b.id)).toEqual(['eng-1', 'pub-0', 'hr-0', 'eng-2']);
  });

  it('CURATOR (carol) gets the full catalog (all visibility gates removed)', async () => {
    const res = await GET(makeListReq('carol'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { books: Array<{ id: string }> };
    // Nothing is filtered out anymore — eng-2 (secrecy 2) is now visible too.
    expect(body.books.map((b) => b.id)).toEqual(['eng-1', 'pub-0', 'hr-0', 'eng-2']);
  });
});
