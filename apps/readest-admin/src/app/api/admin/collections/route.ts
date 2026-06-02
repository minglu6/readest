import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import { createCollection, listCollectionsWithCounts } from '@/libs/collections';
import { badRequestResponse, forbiddenResponse, unauthorizedResponse } from '@/libs/responses';
import { triggerCollectionChangeAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/**
 * `GET /api/admin/collections`
 *
 * List every 书单 (collection) with its current book count for the list-page
 * sidebar. Only `SUPER_ADMIN` may use this endpoint.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may list collections');
  }

  const { db } = getDb();
  const collections = await listCollectionsWithCounts(db);
  return NextResponse.json({
    collections: collections.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      isFeatured: c.isFeatured,
      coverKey: c.coverKey,
      position: c.position,
      bookCount: c.bookCount,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
  });
}

/**
 * `POST /api/admin/collections`
 *
 * Create a new 书单. JSON body:
 *   - `name` (required, non-empty string)
 *   - `description` (optional string | null)
 *   - `isFeatured` (optional boolean, default false)
 *
 * Only `SUPER_ADMIN` may create. Fires the (B3-pending) collection-change
 * trigger after a successful write.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may create collections');
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return badRequestResponse('Expected JSON body');
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length === 0) return badRequestResponse('name must be a non-empty string');

  const description =
    typeof body.description === 'string' && body.description.trim().length > 0
      ? body.description.trim()
      : null;
  const isFeatured = body.isFeatured === true;

  const { db } = getDb();
  const created = await createCollection(db, {
    name,
    description,
    isFeatured,
    ownerUserCode: user.userCode,
  });

  // B3-pending fan-out trigger point — registered now so B3 only swaps the body.
  triggerCollectionChangeAsync('created', { collectionId: created.id });

  return NextResponse.json(
    {
      id: created.id,
      name: created.name,
      description: created.description,
      isFeatured: created.isFeatured,
      coverKey: created.coverKey,
      position: created.position,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    },
    { status: 201 },
  );
}
