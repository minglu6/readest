import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { bookVisibleToUser, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { forbiddenResponse, notFoundResponse, unauthorizedResponse } from '@/libs/responses';

export const runtime = 'nodejs';

/**
 * `GET /api/admin/books/:id`
 *
 * Single-book lookup. Visibility filter applies to non-admins so this endpoint
 * is safe to expose to normal users (P2 client uses it for the detail view).
 */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');

  if (!user.roles.includes('SUPER_ADMIN') && !bookVisibleToUser(user, book)) {
    return forbiddenResponse('book not visible to current user');
  }

  return NextResponse.json({
    id: book.id,
    hash: book.hash,
    title: book.title,
    author: book.author,
    format: book.format,
    fileSize: book.fileSize,
    uploadedAt: book.uploadedAt.toISOString(),
    metadata: book.metadata,
  });
}
