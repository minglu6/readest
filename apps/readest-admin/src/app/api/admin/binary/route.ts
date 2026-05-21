/**
 * `GET|HEAD /api/admin/binary?hash=<book_hash>`
 *
 * P6 cross-app endpoint — user-app's storage download handler proxies
 * binaries from here when the requested `fileKey` belongs to a book that
 * was synced from admin → Supabase (Plan B P1-P5). Plan B sync writes the
 * Supabase `books` row but does NOT replicate the binary into the
 * user-app's MinIO; the binary stays on admin MinIO under
 * `books/raw/<hash>.<ext>`. user-app server-side fetches this endpoint to
 * stream the bytes back to the client.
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
}

async function lookupBookByHash(hash: string): Promise<BookBinaryRow | null> {
  const { db } = getDb();
  const rows = await db
    .select({
      fileKey: books.fileKey,
      fileSize: books.fileSize,
      format: books.format,
    })
    .from(books)
    .where(eq(books.hash, hash))
    .limit(1);
  return rows[0] ?? null;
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
