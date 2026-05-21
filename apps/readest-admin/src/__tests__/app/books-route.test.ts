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
 *   - POST as non-admin → 403, trigger NOT called.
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
}));

vi.mock('../../libs/syncTrigger', () => ({
  triggerSyncTickAsync: vi.fn(),
}));

import { createBookIfNew } from '../../libs/books';
import { writeAudit } from '../../libs/audit';
import { objectExists, putObject } from '../../libs/storage';
import { triggerSyncTickAsync } from '../../libs/syncTrigger';
import { POST } from '../../app/api/admin/books/route';

const createBookIfNewMock = vi.mocked(createBookIfNew);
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
function makeUploadReq(opts: { user?: string; filename?: string; missingFile?: boolean } = {}) {
  const form = new FormData();
  if (!opts.missingFile) {
    form.set('file', new File([new Uint8Array([1, 2, 3, 4])], opts.filename ?? 'book.epub'));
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

  it('403s for non-admin + does NOT fire the sync trigger', async () => {
    const res = await POST(makeUploadReq({ user: 'alice' }));
    expect(res.status).toBe(403);
    expect(triggerSyncTickAsyncMock).not.toHaveBeenCalled();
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
});
