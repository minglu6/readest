/**
 * `POST /api/admin/books/:id/ocr/bypass` — SUPER_ADMIN force-publish original scan.
 */

import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { canManageBooks, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { bypassOcrForBook } from '@/libs/ocr';
import {
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
  unprocessableEntityResponse,
} from '@/libs/responses';
import { triggerSyncTickAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canManageBooks(user)) {
    return forbiddenResponse('Only SUPER_ADMIN may bypass OCR');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');
  if (book.ocrStatus !== 'failed' && book.ocrStatus !== 'queued' && book.ocrStatus !== 'processing') {
    return unprocessableEntityResponse('当前书目不在 OCR 暂缓状态');
  }

  await bypassOcrForBook(db, id);
  triggerSyncTickAsync(id);
  return NextResponse.json({ ok: true, ocrStatus: 'bypassed' });
}
