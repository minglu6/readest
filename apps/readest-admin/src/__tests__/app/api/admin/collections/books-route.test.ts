/**
 * Tests for `POST/DELETE /api/admin/collections/:id/books` — Epic B (B2)
 * batch add / remove books to a 书单.
 *
 * What we verify:
 *   - Auth gates (401 / 403) on both verbs.
 *   - Malformed / empty `bookIds` → 400.
 *   - Unknown collection id → 404.
 *   - POST happy path → 200 `{ added }` + trigger('membership').
 *   - DELETE happy path → 200 `{ removed }` + trigger('membership').
 *   - 越权 guard (#5a): 2026-06 smoke-test phase removed ALL visibility gates
 *     from `bookVisibleToUser`, so the add guard no longer rejects on 密级 or
 *     department — it only 403s when a requested book id does NOT exist
 *     (`findBooksByIds` omits it → fail-closed). SUPER_ADMIN is never filtered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookWithMetadata } from '../../../../../libs/auth';
import type { BookCollectionRow } from '../../../../../db/schema';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/collections', () => ({
  addBooksToCollection: vi.fn(),
  findCollectionById: vi.fn(),
  removeBooksFromCollection: vi.fn(),
}));

vi.mock('../../../../../libs/books', () => ({
  findBooksByIds: vi.fn(),
}));

vi.mock('../../../../../libs/syncTrigger', () => ({
  triggerCollectionChangeAsync: vi.fn(),
}));

import {
  addBooksToCollection,
  findCollectionById,
  removeBooksFromCollection,
} from '../../../../../libs/collections';
import { findBooksByIds } from '../../../../../libs/books';
import { triggerCollectionChangeAsync } from '../../../../../libs/syncTrigger';
import { DELETE, POST } from '../../../../../app/api/admin/collections/[id]/books/route';

const addMock = vi.mocked(addBooksToCollection);
const removeMock = vi.mocked(removeBooksFromCollection);
const findCollectionByIdMock = vi.mocked(findCollectionById);
const findBooksByIdsMock = vi.mocked(findBooksByIds);
const triggerMock = vi.mocked(triggerCollectionChangeAsync);

const sampleCollection: BookCollectionRow = {
  id: 'col-1',
  name: '曹老师书单',
  description: null,
  isFeatured: false,
  coverKey: null,
  ownerUserCode: 'admin',
  position: 0,
  createdAt: new Date('2026-06-02T00:00:00Z'),
  updatedAt: new Date('2026-06-02T00:00:00Z'),
};

/** Build a book row with the given visibility knobs (carol = ENG / maxSecrecy 1). */
function bookRow(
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

beforeEach(() => {
  findCollectionByIdMock.mockResolvedValue(sampleCollection);
  addMock.mockResolvedValue(2);
  removeMock.mockResolvedValue(2);
  findBooksByIdsMock.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
});

const ctx = { params: Promise.resolve({ id: 'col-1' }) };

function makeReq(method: string, body?: unknown, user?: string): Request {
  const headers = new Headers();
  if (user) headers.set('X-Mock-User', user);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request('http://localhost/api/admin/collections/col-1/books', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/admin/collections/:id/books', () => {
  it('401s without auth', async () => {
    expect((await POST(makeReq('POST', { bookIds: ['b1'] }), ctx)).status).toBe(401);
  });

  it('403s for NORMAL_USER (alice)', async () => {
    expect((await POST(makeReq('POST', { bookIds: ['b1'] }, 'alice'), ctx)).status).toBe(403);
  });

  it('400s when bookIds is not an array', async () => {
    expect((await POST(makeReq('POST', { bookIds: 'b1' }, 'admin'), ctx)).status).toBe(400);
  });

  it('400s when bookIds is empty', async () => {
    expect((await POST(makeReq('POST', { bookIds: [] }, 'admin'), ctx)).status).toBe(400);
  });

  it('404s when the collection is unknown', async () => {
    findCollectionByIdMock.mockResolvedValueOnce(null);
    const res = await POST(makeReq('POST', { bookIds: ['b1'] }, 'admin'), ctx);
    expect(res.status).toBe(404);
    expect(addMock).not.toHaveBeenCalled();
  });

  it('adds the books + fires the membership trigger', async () => {
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'admin'), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { added: number };
    expect(body.added).toBe(2);
    expect(addMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
    expect(triggerMock).toHaveBeenCalledWith('membership', {
      collectionId: 'col-1',
      bookIds: ['b1', 'b2'],
    });
  });

  it('SUPER_ADMIN add is NOT visibility-filtered (never loads books for the guard)', async () => {
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'admin'), ctx);
    expect(res.status).toBe(200);
    // The越权 guard is SUPER_ADMIN-bypassed, so findBooksByIds is never called.
    expect(findBooksByIdsMock).not.toHaveBeenCalled();
  });

  it('CURATOR (carol) may add books that are all within her reach', async () => {
    // carol = ENG / maxSecrecy 1. Both books are ENG @ level 1 → visible.
    findBooksByIdsMock.mockResolvedValueOnce([bookRow('b1', 1, ['ENG']), bookRow('b2', 0, ['*'])]);
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(addMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
    expect(triggerMock).toHaveBeenCalledWith('membership', {
      collectionId: 'col-1',
      bookIds: ['b1', 'b2'],
    });
  });

  // 2026-06 smoke-test phase: ALL visibility gates removed from
  // `bookVisibleToUser` — 密级 no longer blocks anything. An above-密级 book that
  // EXISTS now clears the 越权 guard, so the batch goes through (b1 + b2 both
  // resolve, so both are "visible").
  it('CURATOR (carol) may add an above-密级 book now (密级 gate removed)', async () => {
    findBooksByIdsMock.mockResolvedValueOnce([
      bookRow('b1', 1, ['ENG']),
      bookRow('b2', 3, ['ENG']),
    ]);
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(addMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
    expect(triggerMock).toHaveBeenCalledWith('membership', {
      collectionId: 'col-1',
      bookIds: ['b1', 'b2'],
    });
  });

  // Department scoping is also removed: a cross-department book that exists
  // clears the guard too.
  it('CURATOR (carol) may add a cross-department book now (department gate removed)', async () => {
    findBooksByIdsMock.mockResolvedValueOnce([bookRow('b1', 1, ['ENG']), bookRow('b2', 0, ['HR'])]);
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(addMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
    expect(triggerMock).toHaveBeenCalledWith('membership', {
      collectionId: 'col-1',
      bookIds: ['b1', 'b2'],
    });
  });

  it('CURATOR (carol) is 403d when a requested book id does not exist (fail-closed)', async () => {
    // findBooksByIds returns only b1; b2 is missing → treated as out-of-reach.
    findBooksByIdsMock.mockResolvedValueOnce([bookRow('b1', 1, ['ENG'])]);
    const res = await POST(makeReq('POST', { bookIds: ['b1', 'b2'] }, 'carol'), ctx);
    expect(res.status).toBe(403);
    expect(addMock).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/admin/collections/:id/books', () => {
  it('401s without auth', async () => {
    expect((await DELETE(makeReq('DELETE', { bookIds: ['b1'] }), ctx)).status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // remove members. DELETE has no visibility guard (removal cannot leak
  // content), so NORMAL_USER (alice) now succeeds (200).
  it('allows a NORMAL_USER (alice) to remove members', async () => {
    const res = await DELETE(makeReq('DELETE', { bookIds: ['b1'] }, 'alice'), ctx);
    expect(res.status).toBe(200);
    expect(removeMock).toHaveBeenCalledTimes(1);
  });

  it('CURATOR (carol) may remove members WITHOUT a visibility check', async () => {
    // Removal cannot leak content, so the guard does not run on DELETE — even a
    // book carol cannot see can be taken out. findBooksByIds is never consulted.
    const res = await DELETE(makeReq('DELETE', { bookIds: ['b1', 'b2'] }, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(findBooksByIdsMock).not.toHaveBeenCalled();
    expect(removeMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
  });

  it('400s when bookIds is empty', async () => {
    expect((await DELETE(makeReq('DELETE', { bookIds: [] }, 'admin'), ctx)).status).toBe(400);
  });

  it('removes the books + fires the membership trigger', async () => {
    const res = await DELETE(makeReq('DELETE', { bookIds: ['b1', 'b2'] }, 'admin'), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { removed: number };
    expect(body.removed).toBe(2);
    expect(removeMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1', ['b1', 'b2']);
    expect(triggerMock).toHaveBeenCalledWith('membership', {
      collectionId: 'col-1',
      bookIds: ['b1', 'b2'],
    });
  });
});
