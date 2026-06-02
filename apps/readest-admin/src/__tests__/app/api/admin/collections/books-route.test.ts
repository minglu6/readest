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
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookCollectionRow } from '../../../../../db/schema';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/collections', () => ({
  addBooksToCollection: vi.fn(),
  findCollectionById: vi.fn(),
  removeBooksFromCollection: vi.fn(),
}));

vi.mock('../../../../../libs/syncTrigger', () => ({
  triggerCollectionChangeAsync: vi.fn(),
}));

import {
  addBooksToCollection,
  findCollectionById,
  removeBooksFromCollection,
} from '../../../../../libs/collections';
import { triggerCollectionChangeAsync } from '../../../../../libs/syncTrigger';
import { DELETE, POST } from '../../../../../app/api/admin/collections/[id]/books/route';

const addMock = vi.mocked(addBooksToCollection);
const removeMock = vi.mocked(removeBooksFromCollection);
const findCollectionByIdMock = vi.mocked(findCollectionById);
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

beforeEach(() => {
  findCollectionByIdMock.mockResolvedValue(sampleCollection);
  addMock.mockResolvedValue(2);
  removeMock.mockResolvedValue(2);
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

  it('403s for non-admin', async () => {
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
});

describe('DELETE /api/admin/collections/:id/books', () => {
  it('401s without auth', async () => {
    expect((await DELETE(makeReq('DELETE', { bookIds: ['b1'] }), ctx)).status).toBe(401);
  });

  it('403s for non-admin', async () => {
    expect((await DELETE(makeReq('DELETE', { bookIds: ['b1'] }, 'alice'), ctx)).status).toBe(403);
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
