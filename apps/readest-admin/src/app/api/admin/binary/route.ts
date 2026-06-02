/**
 * `GET|HEAD /api/admin/binary?hash=<book_hash>[&kind=raw|cover]`
 *
 * P6 cross-app endpoint — user-app's storage download handler proxies
 * binaries from here when the requested `fileKey` belongs to a book that
 * was synced from admin → Supabase (Plan B P1-P5). Plan B sync writes the
 * Supabase `books` row but does NOT replicate the binary into the
 * user-app's MinIO; the binary stays on admin MinIO under
 * `books/raw/<hash>.<ext>`. user-app server-side fetches this endpoint to
 * stream the bytes back to the client.
 *
 * `kind=cover` (Epic A3) serves the book's extracted cover image
 * (`books/cover/<hash>.<ext>`) instead of the raw file, with an
 * image content-type derived from the cover key extension. The user-app
 * cover proxy (B4) consumes this so reader libraries show admin-synced
 * covers. `kind=raw` (default) preserves the original octet-stream
 * download behaviour. A book with no cover returns 404 under `kind=cover`.
 *
 * Protected by `Authorization: Bearer ${CRON_SECRET}` so only the
 * trusted user-app server can pull binaries — never the browser directly.
 *
 * Responses:
 *   - 200 (GET) — `octet-stream` body with `Content-Length` and
 *     `Content-Disposition: attachment; filename="<hash>.<ext>"`
 *   - 200 (HEAD) — same headers, empty body (existence probe)
 *   - 400 — missing `hash` query
 *   - 401 — missing / wrong bearer
 *   - 404 — `books.hash` not found
 *   - 500 — `CRON_SECRET` not configured
 *   - 502 — S3 fetch failed / body empty
 */
import { eq } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';

import { getDb } from '@/db/client';
import { books } from '@/db/schema';
import { getObjectStream } from '@/libs/storage';
import { logSyncEvent } from '@/libs/syncLogger';

export const runtime = 'nodejs';

/** Map a lower-case image extension to a MIME type for the cover response. */
const COVER_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
};

/** Derive a cover image content-type from its object key (defaults to jpeg). */
function coverContentType(coverKey: string): string {
  const dot = coverKey.lastIndexOf('.');
  const ext = dot >= 0 ? coverKey.slice(dot + 1).toLowerCase() : '';
  return COVER_EXT_TO_MIME[ext] ?? 'image/jpeg';
}

function unauthorizedOrConfigError(req: NextRequest): NextResponse | null {
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  const auth = req.headers.get('authorization') ?? '';
  if (auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

interface BookBinaryRow {
  fileKey: string;
  fileSize: number;
  format: string;
  coverKey: string | null;
}

async function lookupBookByHash(hash: string): Promise<BookBinaryRow | null> {
  const { db } = getDb();
  const rows = await db
    .select({
      fileKey: books.fileKey,
      fileSize: books.fileSize,
      format: books.format,
      coverKey: books.coverKey,
    })
    .from(books)
    .where(eq(books.hash, hash))
    .limit(1);
  return rows[0] ?? null;
}

/** Normalise the `kind` query param to the supported set (default `raw`). */
function resolveKind(req: NextRequest): 'raw' | 'cover' {
  return new URL(req.url).searchParams.get('kind') === 'cover' ? 'cover' : 'raw';
}

export async function HEAD(req: NextRequest): Promise<NextResponse> {
  const failure = unauthorizedOrConfigError(req);
  if (failure) return failure;

  const hash = new URL(req.url).searchParams.get('hash');
  if (!hash) {
    return new NextResponse(null, { status: 400 });
  }

  const row = await lookupBookByHash(hash);
  if (!row) {
    logSyncEvent('warn', 'adminBinaryNotFound', { hash, method: 'HEAD' });
    return new NextResponse(null, { status: 404 });
  }

  if (resolveKind(req) === 'cover') {
    if (!row.coverKey) {
      logSyncEvent('warn', 'adminCoverNotFound', { hash, method: 'HEAD' });
      return new NextResponse(null, { status: 404 });
    }
    // Cover byte length isn't tracked in the admin catalog, so HEAD only
    // confirms existence + advertises the content-type.
    return new NextResponse(null, {
      status: 200,
      headers: { 'Content-Type': coverContentType(row.coverKey) },
    });
  }

  return new NextResponse(null, {
    status: 200,
    headers: { 'Content-Length': String(row.fileSize) },
  });
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const failure = unauthorizedOrConfigError(req);
  if (failure) return failure;

  const hash = new URL(req.url).searchParams.get('hash');
  if (!hash) {
    return NextResponse.json({ error: 'Missing hash' }, { status: 400 });
  }

  const row = await lookupBookByHash(hash);
  if (!row) {
    logSyncEvent('warn', 'adminBinaryNotFound', { hash, method: 'GET' });
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  if (resolveKind(req) === 'cover') {
    return serveCover(hash, row);
  }

  try {
    const stream = await getObjectStream(row.fileKey);
    if (!stream) {
      logSyncEvent('error', 'adminBinaryS3Failed', {
        hash,
        fileKey: row.fileKey,
        reason: 'getObjectStream returned null',
      });
      return NextResponse.json({ error: 'S3 object missing' }, { status: 502 });
    }
    const ext = row.format.toLowerCase();
    logSyncEvent('info', 'adminBinaryServed', {
      hash,
      fileKey: row.fileKey,
      fileSize: row.fileSize,
    });
    return new NextResponse(stream.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(row.fileSize),
        'Content-Disposition': `attachment; filename="${hash}.${ext}"`,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logSyncEvent('error', 'adminBinaryS3Failed', { hash, fileKey: row.fileKey, error: msg });
    return NextResponse.json({ error: 'S3 fetch failed' }, { status: 502 });
  }
}

/**
 * Stream a book cover image (Epic A3). The cover lives at
 * `books/cover/<hash>.<ext>` in admin MinIO; the content-type is derived from
 * the cover key's extension. Returns 404 when the book has no cover, 502 on an
 * S3 fetch failure / empty body.
 */
async function serveCover(hash: string, row: BookBinaryRow): Promise<NextResponse> {
  if (!row.coverKey) {
    logSyncEvent('warn', 'adminCoverNotFound', { hash, method: 'GET' });
    return NextResponse.json({ error: 'No cover' }, { status: 404 });
  }
  try {
    const stream = await getObjectStream(row.coverKey);
    if (!stream) {
      logSyncEvent('error', 'adminCoverS3Failed', {
        hash,
        coverKey: row.coverKey,
        reason: 'getObjectStream returned null',
      });
      return NextResponse.json({ error: 'S3 object missing' }, { status: 502 });
    }
    const headers: Record<string, string> = {
      'Content-Type': coverContentType(row.coverKey),
      'Cache-Control': 'public, max-age=86400',
    };
    if (stream.contentLength !== undefined) {
      headers['Content-Length'] = String(stream.contentLength);
    }
    logSyncEvent('info', 'adminCoverServed', { hash, coverKey: row.coverKey });
    return new NextResponse(stream.body, { status: 200, headers });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logSyncEvent('error', 'adminCoverS3Failed', { hash, coverKey: row.coverKey, error: msg });
    return NextResponse.json({ error: 'S3 fetch failed' }, { status: 502 });
  }
}
