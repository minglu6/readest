import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import { deleteCollection, findCollectionById, updateCollection } from '@/libs/collections';
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
} from '@/libs/responses';
import { triggerCollectionChangeAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/**
 * `PUT /api/admin/collections/:id`
 *
 * Update a 书单's editable fields. JSON body, any subset of:
 *   - `name` (non-empty string)
 *   - `description` (string | null)
 *   - `isFeatured` (boolean)
 *
 * Only `SUPER_ADMIN` may edit. Flipping `isFeatured` changes what the user-app
 * recommends, so the (B3-pending) collection-change trigger fires after a
 * successful write.
 */
export async function PUT(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may edit collections');
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return badRequestResponse('Expected JSON body');
  }

  const { id } = await ctx.params;
  const patch: Parameters<typeof updateCollection>[2] = {};

  if ('name' in body) {
    if (typeof body.name !== 'string' || body.name.trim().length === 0) {
      return badRequestResponse('name must be a non-empty string');
    }
    patch.name = body.name.trim();
  }
  if ('description' in body) {
    if (body.description === null) {
      patch.description = null;
    } else if (typeof body.description === 'string') {
      const trimmed = body.description.trim();
      patch.description = trimmed.length === 0 ? null : trimmed;
    } else {
      return badRequestResponse('description must be a string or null');
    }
  }
  if ('isFeatured' in body) {
    if (typeof body.isFeatured !== 'boolean') {
      return badRequestResponse('isFeatured must be a boolean');
    }
    patch.isFeatured = body.isFeatured;
  }

  if (Object.keys(patch).length === 0) {
    return badRequestResponse('No editable fields supplied');
  }

  const { db } = getDb();
  const updated = await updateCollection(db, id, patch);
  if (!updated) return notFoundResponse('collection not found');

  triggerCollectionChangeAsync('updated', { collectionId: id });

  return NextResponse.json({
    id: updated.id,
    name: updated.name,
    description: updated.description,
    isFeatured: updated.isFeatured,
    coverKey: updated.coverKey,
    position: updated.position,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  });
}

/**
 * `DELETE /api/admin/collections/:id`
 *
 * Hard-delete a 书单. The `book_collection_items.collection_id` FK is
 * `ON DELETE CASCADE`, so membership rows are dropped in the same statement
 * (the books themselves survive). Only `SUPER_ADMIN` may delete.
 */
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may delete collections');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const existing = await findCollectionById(db, id);
  if (!existing) return notFoundResponse('collection not found');

  const removed = await deleteCollection(db, id);
  if (!removed) return notFoundResponse('collection not found');

  triggerCollectionChangeAsync('deleted', { collectionId: id });

  return NextResponse.json({ deleted: true, id });
}
