import { Buffer } from 'node:buffer';
import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import { writeAudit } from '@/libs/audit';
import { findBookById, setBookCoverKey } from '@/libs/books';
import { extractCoverFromBytes } from '@/libs/coverExtract.server';
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
  unprocessableEntityResponse,
} from '@/libs/responses';
import { coverObjectKey, getObjectBuffer, putObject } from '@/libs/storage';
import { triggerCoverPropagationAsync, triggerSyncTickAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/** Map a cover blob's content-type / filename to a lower-case image ext. */
function detectCoverExt(filename: string | undefined, mimeType: string | undefined): string {
  const lowerName = (filename ?? '').toLowerCase();
  const dot = lowerName.lastIndexOf('.');
  if (dot >= 0) {
    const ext = lowerName.slice(dot + 1);
    if (ext === 'jpeg') return 'jpg';
    if (['jpg', 'png', 'webp', 'gif', 'avif'].includes(ext)) return ext;
  }
  switch (mimeType) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/avif':
      return 'avif';
    default:
      return 'jpg';
  }
}

/**
 * `POST /api/admin/books/:id/cover` — (re-)store a book's cover.
 *
 * Backfill path for books uploaded before A2 (or whose first upload carried no
 * cover). Two input modes:
 *
 *   1. **Client-extracted cover** (multipart `cover` field). The browser
 *      renders the cover (PDF → pdfjs canvas, EPUB/CBZ → fflate) via
 *      `libs/coverExtract.ts` and uploads the resulting blob here. This is the
 *      ONLY path that works for PDFs — the server can't render a PDF page.
 *   2. **Server-side extraction** (no `cover` field). Re-reads the already
 *      stored raw file from MinIO and extracts the cover with the DOM-free zip
 *      parser shared with the client (`libs/coverExtract.server.ts`):
 *        - EPUB / CBZ → extract → store → write coverKey.
 *        - PDF        → 422 (server can't render — re-POST with a client blob).
 *        - other      → 422 unsupported format.
 *
 * Both paths store `books/cover/{hash}.{ext}` in MinIO, write `coverKey`, fire
 * the sync trigger, and propagate the new `cover_url` to the already-synced
 * user-side Supabase rows (narrow single-column UPDATE — never an upsert).
 *
 * Only `SUPER_ADMIN` may run it. Idempotent: re-running overwrites the cover
 * object + coverKey.
 */
export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!user.roles.includes('SUPER_ADMIN')) {
    return forbiddenResponse('Only SUPER_ADMIN may extract book covers');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');

  // Client-extracted cover path: the browser already produced the cover blob
  // (covers PDF too). Only multipart requests carry it — JSON / empty bodies
  // fall through to server-side extraction.
  const clientCover = await readClientCover(request);
  if (clientCover === 'invalid') {
    return badRequestResponse('cover 字段无效（需为非空图片文件）');
  }

  let coverBytes: Buffer;
  let coverContentType: string;
  let coverExt: string;

  if (clientCover) {
    coverBytes = clientCover.bytes;
    coverContentType = clientCover.contentType;
    coverExt = clientCover.ext;
  } else {
    const format = book.format.toUpperCase();
    if (format === 'PDF') {
      return unprocessableEntityResponse('PDF 需由浏览器抽取封面后回传（服务端无法渲染 PDF）');
    }
    if (format !== 'EPUB' && format !== 'CBZ') {
      return unprocessableEntityResponse(`暂不支持从 ${book.format} 抽取封面`);
    }

    const rawBytes = await getObjectBuffer(book.fileKey);
    if (!rawBytes) {
      return notFoundResponse('raw book file not found in storage');
    }

    const extracted = extractCoverFromBytes(format, rawBytes);
    if (!extracted) {
      return unprocessableEntityResponse('未能从文件中找到封面图片');
    }
    coverBytes = Buffer.from(extracted.bytes);
    coverContentType = extracted.contentType;
    coverExt = extracted.ext;
  }

  const coverKey = coverObjectKey(book.hash, coverExt);
  await putObject(coverKey, coverBytes, coverContentType);
  const updated = await setBookCoverKey(db, id, coverKey);
  if (!updated) return notFoundResponse('book not found');

  // Audit is best-effort — log but do not fail the request.
  try {
    await writeAudit(db, {
      userNo: user.userNo,
      bookId: id,
      action: 'update',
      details: { kind: 'update', changes: { coverKey } },
    });
  } catch (err) {
    console.error('Failed to write cover-backfill audit row', err);
  }

  // Fire-and-forget sync trigger so any not-yet-fanned-out pairs pick up the
  // cover, AND a narrow cover_url UPDATE so the already-synced rows (which the
  // idempotent fan-out skips) get the new cover too. Both are non-blocking.
  triggerSyncTickAsync(id);
  triggerCoverPropagationAsync(updated.hash);

  return NextResponse.json({
    id: updated.id,
    hash: updated.hash,
    coverKey: updated.coverKey,
  });
}

/**
 * Pull the optional client-extracted `cover` from a multipart body.
 *
 * Returns:
 *   - the cover payload when a non-empty `cover` File is present,
 *   - `null` when the request is not multipart / has no `cover` field (the
 *     caller falls back to server-side extraction),
 *   - `'invalid'` when a `cover` field is present but malformed (empty / not a
 *     File) so the caller can 400 rather than silently ignore it.
 */
async function readClientCover(
  request: Request,
): Promise<{ bytes: Buffer; contentType: string; ext: string } | null | 'invalid'> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('multipart/form-data')) return null;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return 'invalid';
  }
  const field = form.get('cover');
  if (field === null) return null;
  if (!(field instanceof File) || field.size === 0) return 'invalid';

  const bytes = Buffer.from(await field.arrayBuffer());
  const fieldType = field.type || 'image/jpeg';
  const ext = detectCoverExt(field.name, field.type || undefined);
  return { bytes, contentType: fieldType, ext };
}
