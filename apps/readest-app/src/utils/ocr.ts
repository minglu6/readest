// Pure, side-effect-free helpers for the client-side PDF OCR pipeline
// (task 06-15-pdf-ocr-searchable, PR2). These encode the decisions that govern
// when a scanned PDF becomes a "processing" placeholder, when such placeholders
// are excluded from sync / blocked from opening, and how the OCR worker's
// `ocr_jobs` status drives the placeholder lifecycle.
//
// No React, no I/O, no pdf.js — so every rule below is trivially unit-testable
// and the orchestration layers (hooks / components) just call these.

import type { Book } from '@/types/book';

/** Status values mirrored from the `ocr_jobs` table state machine. */
export type OcrJobStatus = 'pending' | 'processing' | 'done' | 'failed';

/** One row of the `/api/ocr/status` response. */
export interface OcrJobStatusResult {
  /** The original scanned file's hash (= ocr_jobs.book_hash, the query key). */
  bookHash: string;
  status: OcrJobStatus;
  /** Neutral temp object key holding the OCR'd PDF; present once `done`. */
  resultKey?: string | null;
  /** Whether the OCR'd PDF gained an outline/TOC (best-effort). */
  hasToc?: boolean | null;
}

/**
 * A book is a "processing" OCR placeholder when its client-local ocrStatus is
 * 'processing'. Such books exist fully on disk (original scanned file) but must
 * NOT sync and must NOT open as readable.
 */
export const isOcrPlaceholder = (book: Book): boolean => book.ocrStatus === 'processing';

/**
 * Whether opening this book in the reader should be blocked. Only the
 * still-processing placeholder is blocked; a 'failed' book has been degraded to
 * its readable original, and a transferred-in book has its ocrStatus cleared.
 */
export const isReadingBlockedByOcr = (book: Book): boolean => isOcrPlaceholder(book);

/**
 * Whether this book should be excluded from the books /sync push. Placeholders
 * are local-only (Decision 8) until they either transfer to a new book (done)
 * or are degraded (failed → ocrStatus cleared / set to 'failed').
 */
export const isExcludedFromSync = (book: Book): boolean => isOcrPlaceholder(book);

/**
 * Derive the `needsOcr` upload flag from a book. True only for a scanned PDF
 * placeholder, so the server enqueues an OCR job for it. Reads the PR1-written
 * `metadata.isScanned` and the PR2 placeholder marker so a normal (already
 * searchable) book is never flagged.
 */
export const deriveNeedsOcr = (book: Book): boolean =>
  book.metadata?.isScanned === true && book.ocrStatus === 'processing';

/**
 * Decide whether a freshly imported book should be tagged as an OCR placeholder.
 * Only brand-new scanned PDFs (no pre-existing library entry being re-imported)
 * become placeholders — a re-import of an already-known book keeps its identity.
 */
export const shouldMarkOcrPlaceholder = (
  metadataIsScanned: boolean | undefined,
  isExistingBook: boolean,
): boolean => metadataIsScanned === true && !isExistingBook;

/** Outcome of reconciling a placeholder against its latest `ocr_jobs` status. */
export type OcrReconcileAction =
  | { kind: 'none' }
  | { kind: 'promote'; resultKey: string }
  | { kind: 'degrade' };

/**
 * Given a placeholder book and its current job status, decide what the polling
 * hook should do. Pure so the branching is exhaustively testable:
 *   - done + resultKey → promote (download OCR'd file, import as new book)
 *   - failed → degrade (clear placeholder, keep readable original)
 *   - pending/processing/missing/done-without-key → wait
 */
export const reconcileOcrJob = (job: OcrJobStatusResult | undefined): OcrReconcileAction => {
  if (!job) return { kind: 'none' };
  if (job.status === 'done' && job.resultKey) {
    return { kind: 'promote', resultKey: job.resultKey };
  }
  if (job.status === 'failed') {
    return { kind: 'degrade' };
  }
  return { kind: 'none' };
};

/**
 * Collect the original-file hashes of every processing placeholder in a
 * library. Used by the polling hook both to decide whether to poll at all
 * (empty → don't) and to build the `/api/ocr/status` query.
 */
export const getOcrPlaceholderHashes = (library: Book[]): string[] =>
  library.filter(isOcrPlaceholder).map((book) => book.hash);
