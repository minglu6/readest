/**
 * Tests for `PUT/DELETE /api/admin/books/:id` — book metadata update + hard
 * delete.
 *
 * We stub the layers below the route handler:
 *
 * - `getDb` (db/client) returns a sentinel so the route doesn't touch PG.
 * - `findBookById`, `updateBookMetadata`, `deleteBook` (libs/books) replaced
 *   with vi.fn so we can drive the route's branches without a DB.
 * - `writeAudit` (libs/audit) replaced so the assertion can check the row
 *   shape (kind / changes / snapshot).
 * - `deleteObject` (libs/storage) replaced so we never touch MinIO.
 *
 * What we verify:
 *
 *   - PUT without auth → 401
 *   - PUT as any logged-in user (role gating removed 2026-06) → succeeds
 *   - PUT with invalid secrecyLevel → 400
 *   - PUT with an unknown id → 404
 *   - PUT happy path → calls updateBookMetadata + writeAudit("update")
 *   - DELETE without auth → 401
 *   - DELETE as any logged-in user (role gating removed 2026-06) → succeeds
 *   - DELETE happy path → calls writeAudit("delete", snapshot) + deleteBook
 *     + deleteObject (best-effort)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookWithMetadata } from '../../libs/auth';

// Hoist-safe vi.mock calls — vitest hoists these above the imports.
vi.mock('../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../libs/books', () => ({
  findBookById: vi.fn(),
  updateBookMetadata: vi.fn(),
  deleteBook: vi.fn(),
}));

vi.mock('../../libs/collections', () => ({
  listCollectionIdsForBook: vi.fn().mockResolvedValue([]),
  setBookCollections: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../libs/audit', async () => {
  const actual = await vi.importActual<typeof import('../../libs/audit')>('../../libs/audit');
  return {
    ...actual,
    writeAudit: vi.fn().mockResolvedValue('audit-id'),
  };
});

vi.mock('../../libs/storage', () => ({
  deleteObject: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../libs/syncTrigger', () => ({
  triggerSyncTickAsync: vi.fn(),
  triggerSyncDeleteAsync: vi.fn(),
  triggerDepartmentsChangeAsync: vi.fn(),
}));

import { findBookById, updateBookMetadata, deleteBook } from '../../libs/books';
import { writeAudit } from '../../libs/audit';
import { deleteObject } from '../../libs/storage';
import {
  triggerDepartmentsChangeAsync,
  triggerSyncDeleteAsync,
  triggerSyncTickAsync,
} from '../../libs/syncTrigger';
import { DELETE, GET, PUT } from '../../app/api/admin/books/[id]/route';

const findBookByIdMock = vi.mocked(findBookById);
const updateBookMetadataMock = vi.mocked(updateBookMetadata);
const deleteBookMock = vi.mocked(deleteBook);
const writeAuditMock = vi.mocked(writeAudit);
const deleteObjectMock = vi.mocked(deleteObject);
const triggerSyncTickAsyncMock = vi.mocked(triggerSyncTickAsync);
const triggerSyncDeleteAsyncMock = vi.mocked(triggerSyncDeleteAsync);
const triggerDepartmentsChangeAsyncMock = vi.mocked(triggerDepartmentsChangeAsync);

const sampleBook: BookWithMetadata = {
  id: 'book-1',
  hash: 'abc123',
  format: 'PDF',
  title: 'Sample',
  author: 'A',
  fileKey: 'books/raw/abc123.pdf',
  fileSize: 1234,
  coverKey: null,
  uploadedAt: new Date('2026-05-18T00:00:00Z'),
  metadata: {
    bookId: 'book-1',
    category: '读物',
    departments: ['HR'],
    secrecyLevel: 1,
    requiredRoles: null,
    description: null,
    publishedAt: null,
  },
};

beforeEach(() => {
  findBookByIdMock.mockResolvedValue(sampleBook);
  updateBookMetadataMock.mockResolvedValue(sampleBook);
  deleteBookMock.mockResolvedValue(true);
  writeAuditMock.mockResolvedValue('audit-id');
  deleteObjectMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.clearAllMocks();
});

function makeReq(url: string, init: RequestInit & { user?: string } = {}): Request {
  const headers = new Headers(init.headers);
  if (init.user) headers.set('X-Mock-User', init.user);
  return new Request(url, { ...init, headers });
}

const ctx = { params: Promise.resolve({ id: 'book-1' }) };

describe('PUT /api/admin/books/:id', () => {
  it('401s when no auth is supplied', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'X' }),
      }),
      ctx,
    );
    expect(res.status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // edit book metadata. NORMAL_USER (alice) now passes the gate and updates.
  it('allows NORMAL_USER (alice) to edit book metadata', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'X' }),
        user: 'alice',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(updateBookMetadataMock).toHaveBeenCalledTimes(1);
  });

  it('allows CURATOR (carol) to edit book metadata', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'X' }),
        user: 'carol',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(updateBookMetadataMock).toHaveBeenCalledTimes(1);
  });

  it('400s on invalid JSON body', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: 'not-json',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(400);
  });

  it('400s on invalid secrecyLevel', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secrecyLevel: 9 }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(400);
  });

  it('400s when no editable fields are supplied', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(400);
  });

  it('404s when the book id is unknown', async () => {
    findBookByIdMock.mockResolvedValueOnce(null);
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'X' }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(404);
  });

  it('updates and writes an audit row on the happy path', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '改名了', secrecyLevel: 2 }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(updateBookMetadataMock).toHaveBeenCalledTimes(1);
    const [, , patch] = updateBookMetadataMock.mock.calls[0]!;
    expect(patch.title).toBe('改名了');
    expect(patch.secrecyLevel).toBe(2);
    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    const writeArg = writeAuditMock.mock.calls[0]![1]!;
    expect(writeArg.action).toBe('update');
    // SSO migration: audit_log is now keyed by iSungrow userNo. Mock dev users
    // carry the `'mock-'` prefix so they cannot collide with real numeric IDs.
    expect(writeArg.userNo).toBe('mock-admin');
    expect(writeArg.details).toMatchObject({ kind: 'update' });
  });

  it('fires the P3 sync trigger with the URL bookId after a successful update', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '改名了' }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncTickAsyncMock).toHaveBeenCalledWith('book-1');
  });

  it('does not call the sync trigger when validation fails (no DB write happened)', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secrecyLevel: 9 }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(400);
    expect(triggerSyncTickAsyncMock).not.toHaveBeenCalled();
  });

  // P4 — departments-change trigger wiring.
  it('fires the P4 departments-change trigger when departments is in patch', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ departments: ['ENG'] }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(triggerDepartmentsChangeAsyncMock).toHaveBeenCalledTimes(1);
    // (id, oldDepts from sampleBook.metadata.departments, newDepts from patch)
    expect(triggerDepartmentsChangeAsyncMock).toHaveBeenCalledWith('book-1', ['HR'], ['ENG']);
  });

  it('fires the P4 departments-change trigger with null newDepts when departments=null in body', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ departments: null }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(triggerDepartmentsChangeAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerDepartmentsChangeAsyncMock).toHaveBeenCalledWith('book-1', ['HR'], null);
  });

  it('does NOT fire the P4 departments-change trigger when departments is absent from the patch', async () => {
    const res = await PUT(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        // Only `title` — no `departments` key. Should NOT trigger
        // department propagation (avoids an extra Supabase round-trip per
        // non-departments PUT).
        body: JSON.stringify({ title: 'just rename' }),
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(triggerDepartmentsChangeAsyncMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/admin/books/:id', () => {
  it('401s without auth', async () => {
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', { method: 'DELETE' }),
      ctx,
    );
    expect(res.status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // delete a book. NORMAL_USER (alice) now passes the gate and deletes.
  it('allows NORMAL_USER (alice) to delete a book', async () => {
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'alice',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(deleteBookMock).toHaveBeenCalledTimes(1);
  });

  it('allows CURATOR (carol) to delete a book', async () => {
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'carol',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(deleteBookMock).toHaveBeenCalledTimes(1);
  });

  it('404s when the book is missing', async () => {
    findBookByIdMock.mockResolvedValueOnce(null);
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(404);
  });

  it('writes an audit snapshot, deletes the row, and removes the S3 object', async () => {
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    // Audit first so the snapshot is captured even if delete fails downstream.
    expect(writeAuditMock).toHaveBeenCalledTimes(1);
    const auditArg = writeAuditMock.mock.calls[0]![1]!;
    expect(auditArg.action).toBe('delete');
    expect(auditArg.details).toMatchObject({
      kind: 'delete',
      snapshot: { id: 'book-1', hash: 'abc123' },
    });
    expect(deleteBookMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'book-1');
    expect(deleteObjectMock).toHaveBeenCalledWith('books/raw/abc123.pdf');
  });

  it('still returns 200 when MinIO cleanup fails (best-effort)', async () => {
    // We intentionally trigger the route's `console.error("Failed to delete MinIO …")`
    // branch; silence it so the test output stays clean.
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    deleteObjectMock.mockRejectedValueOnce(new Error('S3 down'));
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  // P4 — sync-delete trigger wiring.
  it('fires the P4 sync-delete trigger with the captured book hash on success', async () => {
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(triggerSyncDeleteAsyncMock).toHaveBeenCalledTimes(1);
    expect(triggerSyncDeleteAsyncMock).toHaveBeenCalledWith('abc123');
  });

  it('does NOT fire the P4 sync-delete trigger when the book is missing (404 path)', async () => {
    findBookByIdMock.mockResolvedValueOnce(null);
    const res = await DELETE(
      makeReq('http://localhost/api/admin/books/book-1', {
        method: 'DELETE',
        user: 'admin',
      }),
      ctx,
    );
    expect(res.status).toBe(404);
    expect(triggerSyncDeleteAsyncMock).not.toHaveBeenCalled();
  });
});

/**
 * `GET /api/admin/books/:id` — visibility. The single-book gate runs
 * `bookVisibleToUser` for non-SUPER_ADMIN.
 *
 * 2026-06 smoke-test phase: ALL visibility limits were removed from
 * `bookVisibleToUser` (neither 密级 nor department gates anything), so a
 * logged-in non-admin can now read ANY book — cross-department AND above their
 * 密级. The only non-200 paths left on this route are 401 (no auth) and 404
 * (unknown id).
 */
describe('GET /api/admin/books/:id — visibility (all gates removed)', () => {
  it('returns a cross-department book to a non-admin', async () => {
    // sampleBook is HR / secrecy 1; carol is ENG / maxSecrecy 1. Department no
    // longer matters, so it is visible.
    findBookByIdMock.mockResolvedValueOnce(sampleBook);
    const res = await GET(
      makeReq('http://localhost/api/admin/books/book-1', { user: 'carol' }),
      ctx,
    );
    expect(res.status).toBe(200);
  });

  it('returns an above-密级 book to a non-admin now (密级 gate removed)', async () => {
    // secrecy 2 > carol's maxSecrecy (1), but the 密级 gate is removed, so it is
    // now visible (was a 403 before the smoke-test change).
    const secretBook: BookWithMetadata = {
      ...sampleBook,
      metadata: { ...sampleBook.metadata, departments: ['ENG'], secrecyLevel: 2 },
    };
    findBookByIdMock.mockResolvedValueOnce(secretBook);
    const res = await GET(
      makeReq('http://localhost/api/admin/books/book-1', { user: 'carol' }),
      ctx,
    );
    expect(res.status).toBe(200);
  });

  it('SUPER_ADMIN can read any book regardless of visibility', async () => {
    findBookByIdMock.mockResolvedValueOnce(sampleBook);
    const res = await GET(
      makeReq('http://localhost/api/admin/books/book-1', { user: 'admin' }),
      ctx,
    );
    expect(res.status).toBe(200);
  });
});
