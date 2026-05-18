import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { filterBooksForUser, resolveUserFromRequest } from '@/libs/auth';
import { listAllBooks } from '@/libs/books';
import { OPDS_MIME_FEED, mediaTypeForFormat, serializeOPDSFeed } from '@/libs/opds';
import { unauthorizedResponse } from '@/libs/responses';

export const runtime = 'nodejs';

/**
 * `GET /opds/v1/feed`
 *
 * Returns the OPDS 2.0 JSON feed filtered by the calling user's permissions.
 * No paging in MVP — small library + single admin operator. Pagination shows
 * up in P1 with the admin UI.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();

  const { db } = getDb();
  const all = await listAllBooks(db);
  const visible = filterBooksForUser(user, all);

  const url = new URL(request.url);
  const selfHref = `${url.pathname}${url.search}`;

  // Resolve acquisition link to our app-side endpoint; the file route will
  // re-check visibility and 302 to a presigned MinIO URL. Keeping the
  // canonical href under our origin keeps the link stable even when MinIO
  // moves / rotates credentials.
  const baseAcq = `${url.origin}/opds/v1/books`;

  const feed = serializeOPDSFeed({
    title: 'Sungrow Enterprise Library',
    selfHref,
    modified: new Date(),
    acquisitionFor: (book) => ({
      href: `${baseAcq}/${book.id}/file`,
      type: mediaTypeForFormat(book.format),
    }),
    books: visible,
  });

  return new NextResponse(JSON.stringify(feed), {
    status: 200,
    headers: { 'Content-Type': OPDS_MIME_FEED },
  });
}
