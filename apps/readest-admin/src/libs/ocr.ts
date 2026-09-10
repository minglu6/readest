/**
 * Admin OCR queue + promote helpers.
 */

import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { books, ocrJobs, type BookOcrStatus } from '../db/schema';
import { sha256Hex } from './hash';
import { deleteObject, getObjectBuffer, putObject, rawObjectKey } from './storage';

export async function enqueueOcrJob(
  db: Db,
  input: { bookId: string; srcKey: string },
): Promise<{ jobId: string }> {
  await db.update(books).set({ ocrStatus: 'queued' satisfies BookOcrStatus }).where(eq(books.id, input.bookId));

  const [row] = await db
    .insert(ocrJobs)
    .values({
      bookId: input.bookId,
      srcKey: input.srcKey,
      status: 'pending',
    })
    .returning({ id: ocrJobs.id });
  if (!row) throw new Error('Failed to insert ocr_jobs row');
  return { jobId: row.id };
}

export async function markBookOcrStatus(
  db: Db,
  bookId: string,
  status: BookOcrStatus,
  extras: { hasToc?: boolean | null } = {},
): Promise<void> {
  await db
    .update(books)
    .set({
      ocrStatus: status,
      ...(extras.hasToc !== undefined ? { hasToc: extras.hasToc } : {}),
    })
    .where(eq(books.id, bookId));
}

/**
 * Re-queue a failed (or stuck) book for OCR. Creates a fresh pending job.
 */
export async function retryOcrForBook(db: Db, bookId: string): Promise<{ jobId: string }> {
  const [book] = await db.select().from(books).where(eq(books.id, bookId)).limit(1);
  if (!book) throw new Error('book not found');
  if (book.format.toUpperCase() !== 'PDF') throw new Error('only PDF supports OCR');
  return enqueueOcrJob(db, { bookId: book.id, srcKey: book.fileKey });
}

/**
 * Operator force-publish: clear hold and allow sync of the original scan.
 */
export async function bypassOcrForBook(db: Db, bookId: string): Promise<void> {
  await markBookOcrStatus(db, bookId, 'bypassed');
}

export type PromoteResult = {
  bookId: string;
  oldHash: string;
  newHash: string;
  hasToc: boolean;
};

/**
 * Download OCR result, replace the book's raw object + hash in place, mark completed.
 */
export async function promoteOcrJob(db: Db, jobId: string): Promise<PromoteResult> {
  const [job] = await db.select().from(ocrJobs).where(eq(ocrJobs.id, jobId)).limit(1);
  if (!job) throw new Error(`ocr job not found: ${jobId}`);
  if (!job.resultKey) throw new Error(`ocr job ${jobId} has no result_key`);

  const [book] = await db.select().from(books).where(eq(books.id, job.bookId)).limit(1);
  if (!book) throw new Error(`book not found for job ${jobId}`);

  const resultBuf = await getObjectBuffer(job.resultKey);
  if (!resultBuf) throw new Error(`OCR result object missing: ${job.resultKey}`);

  const newHash = sha256Hex(resultBuf);
  const newKey = rawObjectKey(newHash, 'PDF');
  const oldKey = book.fileKey;
  const oldHash = book.hash;

  if (newHash !== oldHash || newKey !== oldKey) {
    await putObject(newKey, resultBuf, 'application/pdf');
  }

  await db
    .update(books)
    .set({
      hash: newHash,
      fileKey: newKey,
      fileSize: resultBuf.length,
      ocrStatus: 'completed' satisfies BookOcrStatus,
      hasToc: job.hasToc ?? false,
    })
    .where(eq(books.id, book.id));

  await db
    .update(ocrJobs)
    .set({
      status: 'done',
      resultHash: newHash,
      updatedAt: new Date(),
    })
    .where(eq(ocrJobs.id, jobId));

  if (oldKey !== newKey) {
    try {
      await deleteObject(oldKey);
    } catch (err) {
      console.error('[ocr] failed to delete old raw object', oldKey, err);
    }
  }
  if (job.resultKey !== newKey) {
    try {
      await deleteObject(job.resultKey);
    } catch (err) {
      console.error('[ocr] failed to delete tmp OCR object', job.resultKey, err);
    }
  }

  return {
    bookId: book.id,
    oldHash,
    newHash,
    hasToc: job.hasToc ?? false,
  };
}

export async function findLatestOcrJobForBook(db: Db, bookId: string) {
  const rows = await db
    .select()
    .from(ocrJobs)
    .where(eq(ocrJobs.bookId, bookId))
    .orderBy(desc(ocrJobs.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

export async function markJobFailedAndBook(
  db: Db,
  jobId: string,
  bookId: string,
  error: string,
): Promise<void> {
  await db
    .update(ocrJobs)
    .set({ status: 'failed', error, updatedAt: new Date() })
    .where(and(eq(ocrJobs.id, jobId)));
  await markBookOcrStatus(db, bookId, 'failed');
}
