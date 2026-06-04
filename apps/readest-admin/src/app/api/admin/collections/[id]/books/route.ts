import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { bookVisibleToUser, canCurate, resolveUserFromRequest } from '@/libs/auth';
import { findBooksByIds } from '@/libs/books';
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
 * CURATOR + SUPER_ADMIN may use this.
 *
 * 越权防护: a CURATOR may only add books WITHIN their密级/部门 reach. Every
 * `bookId` is loaded + checked with `bookVisibleToUser`; if the batch contains
 * any book the curator cannot see (or an unknown id), the whole request is 403'd
 * before any membership row is written — fail-closed, no partial add.
 * SUPER_ADMIN is not filtered.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canCurate(user)) {
    return forbiddenResponse('需要策展或管理员权限');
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

  // 越权 guard — SUPER_ADMIN bypasses; CURATOR must clear every book. We load
  // all requested books once, then reject the whole batch if any is invisible
  // OR missing (an unknown id is treated as out-of-reach for fail-closed
  // safety). This runs BEFORE the write so a rejected batch adds nothing.
  if (!user.roles.includes('SUPER_ADMIN')) {
    const books = await findBooksByIds(db, bookIds);
    const visibleIds = new Set(books.filter((b) => bookVisibleToUser(user, b)).map((b) => b.id));
    const allVisible = bookIds.every((bookId) => visibleIds.has(bookId));
    if (!allVisible) {
      return forbiddenResponse('无法加入超出你可见范围的书目');
    }
  }

  const added = await addBooksToCollection(db, id, bookIds);

  triggerCollectionChangeAsync('membership', { collectionId: id, bookIds });

  return NextResponse.json({ added });
}

/**
 * `DELETE /api/admin/collections/:id/books`
 *
 * Batch-remove books from a 书单. JSON body `{ bookIds: string[] }`. The books
 * themselves are untouched — only the membership rows go. CURATOR + SUPER_ADMIN
 * may use this. No visibility check on removal — taking a book OUT of a
 * collection cannot leak its contents, so a CURATOR may tidy membership freely.
 */
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canCurate(user)) {
    return forbiddenResponse('需要策展或管理员权限');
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
