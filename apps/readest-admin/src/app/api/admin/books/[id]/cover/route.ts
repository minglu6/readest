import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { resolveUserFromRequest } from '@/libs/auth';
import { writeAudit } from '@/libs/audit';
import { findBookById, setBookCoverKey } from '@/libs/books';
import { extractCoverFromBytes } from '@/libs/coverExtract.server';
import {
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
  unprocessableEntityResponse,
} from '@/libs/responses';
import { coverObjectKey, getObjectBuffer, putObject } from '@/libs/storage';
import { triggerSyncTickAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/**
 * `POST /api/admin/books/:id/cover` — (re-)extract + store a book's cover.
 *
 * Backfill path for books uploaded before A2 (or whose first upload carried no
 * cover). Re-reads the already-stored raw file from MinIO and extracts the
 * cover **server-side** using the DOM-free zip parser shared with the client
 * (`libs/coverExtract.server.ts`).
 *
 *   - EPUB / CBZ → extract → store `books/cover/{hash}.{ext}` → write coverKey.
 *   - PDF        → 422: PDF cover rendering needs a browser canvas, so the
 *                  operator must re-upload the PDF (the client extracts on
 *                  upload). Server-side PDF rendering is a follow-up.
 *   - other      → 422 unsupported format.
 *
 * Only `SUPER_ADMIN` may run it. Idempotent: re-running overwrites the cover
 * object + coverKey. Fires the sync trigger so a future A3 fan-out picks the
 * new cover up.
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

  const format = book.format.toUpperCase();
  if (format === 'PDF') {
    return unprocessableEntityResponse('PDF 需重新上传以生成封面（服务端暂不支持 PDF 渲染）');
  }
  if (format !== 'EPUB' && format !== 'CBZ') {
    return unprocessableEntityResponse(`暂不支持从 ${book.format} 抽取封面`);
  }

  const rawBytes = await getObjectBuffer(book.fileKey);
  if (!rawBytes) {
    return notFoundResponse('raw book file not found in storage');
  }

  const cover = extractCoverFromBytes(format, rawBytes);
  if (!cover) {
    return unprocessableEntityResponse('未能从文件中找到封面图片');
  }

  const coverKey = coverObjectKey(book.hash, cover.ext);
  await putObject(coverKey, cover.bytes, cover.contentType);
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

  // Fire-and-forget sync trigger so a later fan-out (A3) carries the cover.
  triggerSyncTickAsync(id);

  return NextResponse.json({
    id: updated.id,
    hash: updated.hash,
    coverKey: updated.coverKey,
  });
}
