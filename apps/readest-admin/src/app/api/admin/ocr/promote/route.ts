/**
 * `POST /api/admin/ocr/promote`
 *
 * Called by the admin OCR worker after uploading the searchable PDF to
 * `result_key`. Auth: `Authorization: Bearer ${CRON_SECRET}`.
 *
 * Body: `{ jobId: string }`
 *
 * Replaces the book's raw object + hash in place, marks OCR completed, then
 * fire-and-forget syncs to Supabase.
 */

import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { promoteOcrJob } from '@/libs/ocr';
import { triggerSyncTickAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<NextResponse> {
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  const auth = request.headers.get('authorization');
  if (auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  let body: { jobId?: unknown };
  try {
    body = (await request.json()) as { jobId?: unknown };
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 });
  }
  if (typeof body.jobId !== 'string' || body.jobId.length === 0) {
    return NextResponse.json({ error: 'jobId required' }, { status: 400 });
  }

  const { db } = getDb();
  try {
    const result = await promoteOcrJob(db, body.jobId);
    triggerSyncTickAsync(result.bookId);
    return NextResponse.json({
      ok: true,
      bookId: result.bookId,
      oldHash: result.oldHash,
      newHash: result.newHash,
      hasToc: result.hasToc,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[ocr/promote] failed', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
