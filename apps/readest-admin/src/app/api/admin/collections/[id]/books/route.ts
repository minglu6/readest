import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import {
  addBooksToCollection,
  findCollectionById,
  removeBooksFromCollection,
} from '@/libs/collections';
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
} from '@/libs/responses';
import { triggerCollectionChangeAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/**
 * Parse + validate a `{ bookIds: string[] }` JSON body. Returns the cleaned
 * id list, or `null` when the body is malformed / not an array of strings.
 * An empty-but-valid array yields `[]` (the route then 400s — a batch op with
 * no targets is a client error).
 */
function parseBookIds(body: Record<string, unknown>): string[] | null {
  const raw = body.bookIds;
  if (!Array.isArray(raw)) return null;
  const cleaned = raw
    .filter((v): v is string => typeof v === 'string')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  // Distinct count differs => some entries were not strings. Treat any
  // non-string entry as malformed so the caller fixes its payload.
  if (cleaned.length !== raw.length) return null;
  return cleaned;
}

/**
 * `POST /api/admin/collections/:id/books`
 *
 * Batch-add books to a 书单. JSON body `{ bookIds: string[] }`. Idempotent —
 * already-member books are skipped (composite-PK `ON CONFLICT DO NOTHING`).
 * Only `SUPER_ADMIN` may use this.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may modify collection membership');
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return badRequestResponse('Expected JSON body');
  }

  const bookIds = parseBookIds(body);
  if (bookIds === null) return badRequestResponse('bookIds must be an array of strings');
  if (bookIds.length === 0) return badRequestResponse('bookIds must not be empty');

  const { id } = await ctx.params;
  const { db } = getDb();
  const collection = await findCollectionById(db, id);
  if (!collection) return notFoundResponse('collection not found');

  const added = await addBooksToCollection(db, id, bookIds);

  triggerCollectionChangeAsync('membership', { collectionId: id, bookIds });

  return NextResponse.json({ added });
}

/**
 * `DELETE /api/admin/collections/:id/books`
 *
 * Batch-remove books from a 书单. JSON body `{ bookIds: string[] }`. The books
 * themselves are untouched — only the membership rows go. Only `SUPER_ADMIN`
 * may use this.
 */
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may modify collection membership');
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return badRequestResponse('Expected JSON body');
  }

  const bookIds = parseBookIds(body);
  if (bookIds === null) return badRequestResponse('bookIds must be an array of strings');
  if (bookIds.length === 0) return badRequestResponse('bookIds must not be empty');

  const { id } = await ctx.params;
  const { db } = getDb();
  const collection = await findCollectionById(db, id);
  if (!collection) return notFoundResponse('collection not found');

  const removed = await removeBooksFromCollection(db, id, bookIds);

  triggerCollectionChangeAsync('membership', { collectionId: id, bookIds });

  return NextResponse.json({ removed });
}
