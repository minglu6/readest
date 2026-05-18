import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { bookVisibleToUser, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { forbiddenResponse, notFoundResponse, unauthorizedResponse } from '@/libs/responses';
import { presignGetUrl } from '@/libs/storage';

export const runtime = 'nodejs';

/**
 * `GET /opds/v1/books/:id/file`
 *
 * Looks up the book, re-checks visibility, then 302s to a short-lived
 * presigned MinIO URL. We re-check visibility here even though the feed
 * already filtered — the link could be shared and we don't trust the caller
 * to have come from a freshly-filtered feed.
 *
 * Chose presigned URL over server-side streaming for the MVP (PRD Decision 1):
 *   - lower memory pressure (no streaming a 100MB PDF through Node)
 *   - browser handles the actual file download natively
 *   - the URL TTL (default 5 min) means the share-the-link risk window is
 *     small even if someone scraped the redirect.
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

  if (!bookVisibleToUser(user, book)) {
    return forbiddenResponse('book not visible to current user');
  }

  const ext = book.format.toLowerCase();
  const downloadFilename = `${book.title}.${ext === 'unknown' ? 'bin' : ext}`;
  const presigned = await presignGetUrl(book.fileKey, { downloadFilename });

  // 302 → presigned URL. Cache-Control: no-store so a future request with a
  // newer cookie / role doesn't see a stale 302.
  return NextResponse.redirect(presigned, {
    status: 302,
    headers: { 'Cache-Control': 'no-store' },
  });
}
