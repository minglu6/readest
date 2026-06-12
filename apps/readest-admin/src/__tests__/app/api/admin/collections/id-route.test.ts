/**
 * Tests for `PUT/DELETE /api/admin/collections/:id` — Epic B (B2) 书单 edit +
 * delete. Same stubbing strategy as `collections/route.test.ts`.
 *
 * What we verify:
 *   - PUT / DELETE without auth → 401; any logged-in user (role gating removed
 *     2026-06) → succeeds.
 *   - PUT with no editable fields → 400.
 *   - PUT with invalid isFeatured type → 400.
 *   - PUT unknown id → 404; happy path → 200 + trigger.
 *   - DELETE unknown id → 404; happy path → 200 + trigger.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookCollectionRow } from '../../../../../db/schema';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/collections', () => ({
  deleteCollection: vi.fn(),
  findCollectionById: vi.fn(),
  updateCollection: vi.fn(),
}));

vi.mock('../../../../../libs/syncTrigger', () => ({
  triggerCollectionChangeAsync: vi.fn(),
}));

import {
  deleteCollection,
  findCollectionById,
  updateCollection,
} from '../../../../../libs/collections';
import { triggerCollectionChangeAsync } from '../../../../../libs/syncTrigger';
import { DELETE, PUT } from '../../../../../app/api/admin/collections/[id]/route';

const deleteCollectionMock = vi.mocked(deleteCollection);
const findCollectionByIdMock = vi.mocked(findCollectionById);
const updateCollectionMock = vi.mocked(updateCollection);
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
  updateCollectionMock.mockResolvedValue(sampleCollection);
  deleteCollectionMock.mockResolvedValue(true);
});

afterEach(() => {
  vi.clearAllMocks();
});

const ctx = { params: Promise.resolve({ id: 'col-1' }) };

function makeReq(method: string, body?: unknown, user?: string): Request {
  const headers = new Headers();
  if (user) headers.set('X-Mock-User', user);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request('http://localhost/api/admin/collections/col-1', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('PUT /api/admin/collections/:id', () => {
  it('401s without auth', async () => {
    expect((await PUT(makeReq('PUT', { name: 'x' }), ctx)).status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // edit a collection (NORMAL_USER no longer 403s).
  it('allows a NORMAL_USER (alice) to edit a collection', async () => {
    const res = await PUT(makeReq('PUT', { name: 'x' }, 'alice'), ctx);
    expect(res.status).toBe(200);
    expect(updateCollectionMock).toHaveBeenCalledTimes(1);
  });

  it('allows a CURATOR (carol) to edit isFeatured (精选)', async () => {
    const res = await PUT(makeReq('PUT', { isFeatured: true }, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(updateCollectionMock).toHaveBeenCalledTimes(1);
    const [, , patch] = updateCollectionMock.mock.calls[0]!;
    expect(patch.isFeatured).toBe(true);
  });

  it('400s when no editable fields are supplied', async () => {
    const res = await PUT(makeReq('PUT', {}, 'admin'), ctx);
    expect(res.status).toBe(400);
    expect(updateCollectionMock).not.toHaveBeenCalled();
  });

  it('400s when isFeatured is not a boolean', async () => {
    const res = await PUT(makeReq('PUT', { isFeatured: 'yes' }, 'admin'), ctx);
    expect(res.status).toBe(400);
  });

  it('404s when the id is unknown', async () => {
    updateCollectionMock.mockResolvedValueOnce(null);
    const res = await PUT(makeReq('PUT', { name: '改名' }, 'admin'), ctx);
    expect(res.status).toBe(404);
  });

  it('updates + fires the trigger on the happy path', async () => {
    const res = await PUT(makeReq('PUT', { name: '改名', isFeatured: true }, 'admin'), ctx);
    expect(res.status).toBe(200);
    expect(updateCollectionMock).toHaveBeenCalledTimes(1);
    const [, , patch] = updateCollectionMock.mock.calls[0]!;
    expect(patch.name).toBe('改名');
    expect(patch.isFeatured).toBe(true);
    expect(triggerMock).toHaveBeenCalledWith('updated', { collectionId: 'col-1' });
  });
});

describe('DELETE /api/admin/collections/:id', () => {
  it('401s without auth', async () => {
    expect((await DELETE(makeReq('DELETE'), ctx)).status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // delete a collection (NORMAL_USER no longer 403s).
  it('allows a NORMAL_USER (alice) to delete', async () => {
    const res = await DELETE(makeReq('DELETE', undefined, 'alice'), ctx);
    expect(res.status).toBe(200);
    expect(deleteCollectionMock).toHaveBeenCalledTimes(1);
  });

  it('allows a CURATOR (carol) to delete', async () => {
    const res = await DELETE(makeReq('DELETE', undefined, 'carol'), ctx);
    expect(res.status).toBe(200);
    expect(deleteCollectionMock).toHaveBeenCalledTimes(1);
  });

  it('404s when the collection is missing', async () => {
    findCollectionByIdMock.mockResolvedValueOnce(null);
    const res = await DELETE(makeReq('DELETE', undefined, 'admin'), ctx);
    expect(res.status).toBe(404);
    expect(deleteCollectionMock).not.toHaveBeenCalled();
  });

  it('deletes + fires the trigger on the happy path', async () => {
    const res = await DELETE(makeReq('DELETE', undefined, 'admin'), ctx);
    expect(res.status).toBe(200);
    expect(deleteCollectionMock).toHaveBeenCalledWith({ __sentinel: 'db' }, 'col-1');
    expect(triggerMock).toHaveBeenCalledWith('deleted', { collectionId: 'col-1' });
  });
});
