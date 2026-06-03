import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { forbiddenResponse, notFoundResponse, unauthorizedResponse } from '@/libs/responses';
import { getObjectStream } from '@/libs/storage';

export const runtime = 'nodejs';

/**
 * `GET /api/admin/books/:id/raw` — stream a book's raw file to the admin UI.
 *
 * The cover-backfill flow ("生成封面" in the books list) needs the original
 * book bytes in the browser so it can run the client cover extractor
 * (`libs/coverExtract.ts` — pdfjs for PDF, fflate for EPUB/CBZ) and POST the
 * resulting cover back to `/api/admin/books/:id/cover`.
 *
 * The existing `/api/admin/binary?hash&kind=raw` endpoint is bearer-protected
 * with `CRON_SECRET` — which the browser must NEVER hold. This route is the
 * browser-facing equivalent: gated by the same SUPER_ADMIN mock-auth as the
 * rest of the admin app (no shared secret leaves the server), and keyed by the
 * book `id` (what the list page already has) rather than the hash.
 *
 * Responses:
 *   - 200 — `octet-stream` body with `Content-Length`.
 *   - 401 / 403 — auth gates.
 *   - 404 — book not found, or the raw object is missing from storage.
 */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may download raw book files');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');

  const stream = await getObjectStream(book.fileKey);
  if (!stream) return notFoundResponse('raw book file not found in storage');

  const ext = book.format.toLowerCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${book.hash}.${ext}"`,
  };
  if (stream.contentLength !== undefined) {
    headers['Content-Length'] = String(stream.contentLength);
  }
  return new NextResponse(stream.body, { status: 200, headers });
}
