/**
 * Tests for `GET/POST /api/admin/collections` — Epic B (B2) 书单 list + create.
 *
 * Strategy mirrors `book-id-route.test.ts`:
 *   - `getDb` stubbed to a sentinel so the route never touches PG.
 *   - `libs/collections` CRUD primitives mocked so we drive the route's
 *     branches without a DB.
 *   - `triggerCollectionChangeAsync` (libs/syncTrigger) mocked so we can
 *     assert the (B3-pending) trigger fires on a successful create.
 *
 * What we verify:
 *   - GET / POST without auth → 401.
 *   - GET / POST as any logged-in user (role gating removed 2026-06) → succeeds.
 *   - POST with blank name → 400.
 *   - POST happy path → 201 + createCollection + trigger called.
 *   - GET happy path → 200 + serialized list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookCollectionRow } from '../../../../../db/schema';

vi.mock('../../../../../db/client', () => ({
  getDb: () => ({ db: { __sentinel: 'db' } }),
}));

vi.mock('../../../../../libs/collections', () => ({
  createCollection: vi.fn(),
  listCollectionsWithCounts: vi.fn(),
}));

vi.mock('../../../../../libs/syncTrigger', () => ({
  triggerCollectionChangeAsync: vi.fn(),
}));

import { createCollection, listCollectionsWithCounts } from '../../../../../libs/collections';
import { triggerCollectionChangeAsync } from '../../../../../libs/syncTrigger';
import { GET, POST } from '../../../../../app/api/admin/collections/route';

const createCollectionMock = vi.mocked(createCollection);
const listCollectionsWithCountsMock = vi.mocked(listCollectionsWithCounts);
const triggerMock = vi.mocked(triggerCollectionChangeAsync);

const sampleCollection: BookCollectionRow = {
  id: 'col-1',
  name: '曹老师书单',
  description: null,
  isFeatured: false,
  coverKey: null,
  ownerUserCode: 'lightmanlu',
  position: 0,
  createdAt: new Date('2026-06-02T00:00:00Z'),
  updatedAt: new Date('2026-06-02T00:00:00Z'),
};

beforeEach(() => {
  createCollectionMock.mockResolvedValue(sampleCollection);
  listCollectionsWithCountsMock.mockResolvedValue([{ ...sampleCollection, bookCount: 3 }]);
});

afterEach(() => {
  vi.clearAllMocks();
});

function makeReq(method: string, body?: unknown, user?: string): Request {
  const headers = new Headers();
  if (user) headers.set('X-Mock-User', user);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request('http://localhost/api/admin/collections', {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('GET /api/admin/collections', () => {
  it('401s without auth', async () => {
    expect((await GET(makeReq('GET'))).status).toBe(401);
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // list collections (NORMAL_USER no longer 403s).
  it('allows a NORMAL_USER (alice) to list collections', async () => {
    expect((await GET(makeReq('GET', undefined, 'alice'))).status).toBe(200);
  });

  it('allows a CURATOR (carol) to list collections', async () => {
    const res = await GET(makeReq('GET', undefined, 'carol'));
    expect(res.status).toBe(200);
  });

  it('returns the serialized collection list for an admin', async () => {
    const res = await GET(makeReq('GET', undefined, 'admin'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { collections: Array<{ id: string; bookCount: number }> };
    expect(body.collections).toHaveLength(1);
    expect(body.collections[0]!.id).toBe('col-1');
    expect(body.collections[0]!.bookCount).toBe(3);
  });
});

describe('POST /api/admin/collections', () => {
  it('401s without auth + does NOT create', async () => {
    expect((await POST(makeReq('POST', { name: 'x' }))).status).toBe(401);
    expect(createCollectionMock).not.toHaveBeenCalled();
  });

  // 2026-06 product change: role gating removed — any SSO-logged-in user may
  // create a collection. NORMAL_USER (alice) now creates (201) + threads alice
  // as owner.
  it('allows a NORMAL_USER (alice) to create + threads alice as owner', async () => {
    const res = await POST(makeReq('POST', { name: 'x' }, 'alice'));
    expect(res.status).toBe(201);
    expect(createCollectionMock).toHaveBeenCalledTimes(1);
    const [, input] = createCollectionMock.mock.calls[0]!;
    expect(input.ownerUserCode).toBe('alice');
  });

  it('allows a CURATOR (carol) to create + threads carol as owner', async () => {
    const res = await POST(makeReq('POST', { name: '策展书单' }, 'carol'));
    expect(res.status).toBe(201);
    expect(createCollectionMock).toHaveBeenCalledTimes(1);
    const [, input] = createCollectionMock.mock.calls[0]!;
    expect(input.ownerUserCode).toBe('carol');
  });

  it('400s when name is blank', async () => {
    const res = await POST(makeReq('POST', { name: '   ' }, 'admin'));
    expect(res.status).toBe(400);
    expect(createCollectionMock).not.toHaveBeenCalled();
  });

  it('creates the collection + fires the trigger on the happy path', async () => {
    const res = await POST(
      makeReq('POST', { name: '曹老师书单', description: '精选', isFeatured: true }, 'admin'),
    );
    expect(res.status).toBe(201);
    expect(createCollectionMock).toHaveBeenCalledTimes(1);
    const [, input] = createCollectionMock.mock.calls[0]!;
    expect(input.name).toBe('曹老师书单');
    expect(input.isFeatured).toBe(true);
    // owner threaded from the resolved user (mock `admin` → userCode 'admin').
    expect(input.ownerUserCode).toBe('admin');
    expect(triggerMock).toHaveBeenCalledWith('created', { collectionId: 'col-1' });
  });
});
