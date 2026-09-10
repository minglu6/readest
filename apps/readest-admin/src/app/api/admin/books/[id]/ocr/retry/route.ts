/**
 * `POST /api/admin/books/:id/ocr/retry` — SUPER_ADMIN re-queues OCR.
 */

import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { canManageBooks, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { retryOcrForBook } from '@/libs/ocr';
import {
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
  unprocessableEntityResponse,
} from '@/libs/responses';

export const runtime = 'nodejs';

export async function POST(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canManageBooks(user)) {
    return forbiddenResponse('Only SUPER_ADMIN may retry OCR');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');
  if (book.format.toUpperCase() !== 'PDF') {
    return unprocessableEntityResponse('仅 PDF 支持 OCR');
  }

  try {
    const { jobId } = await retryOcrForBook(db, id);
    return NextResponse.json({ ok: true, jobId, ocrStatus: 'queued' });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return unprocessableEntityResponse(message);
  }
}
