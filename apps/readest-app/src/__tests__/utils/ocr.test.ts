import { describe, it, expect } from 'vitest';
import {
  deriveNeedsOcr,
  getOcrPlaceholderHashes,
  isExcludedFromSync,
  isOcrPlaceholder,
  isReadingBlockedByOcr,
  reconcileOcrJob,
  shouldMarkOcrPlaceholder,
  type OcrJobStatusResult,
} from '@/utils/ocr';
import type { Book } from '@/types/book';
import type { BookMetadata } from '@/libs/document';

const makeBook = (overrides: Partial<Book> = {}): Book => ({
  hash: 'h-default',
  format: 'PDF',
  title: 'A Scanned Journal',
  author: 'Anon',
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});

const meta = (isScanned: boolean): BookMetadata => ({
  title: 't',
  author: 'a',
  language: 'en',
  isScanned,
});

describe('isOcrPlaceholder / isReadingBlockedByOcr / isExcludedFromSync', () => {
  it('treats a processing book as a placeholder (blocked from reading + sync)', () => {
    const book = makeBook({ ocrStatus: 'processing' });
    expect(isOcrPlaceholder(book)).toBe(true);
    expect(isReadingBlockedByOcr(book)).toBe(true);
    expect(isExcludedFromSync(book)).toBe(true);
  });

  it('does not treat a failed (degraded) book as a placeholder', () => {
    const book = makeBook({ ocrStatus: 'failed' });
    expect(isOcrPlaceholder(book)).toBe(false);
    expect(isReadingBlockedByOcr(book)).toBe(false);
    expect(isExcludedFromSync(book)).toBe(false);
  });

  it('does not treat a normal book (no ocrStatus) as a placeholder', () => {
    const book = makeBook();
    expect(isOcrPlaceholder(book)).toBe(false);
    expect(isReadingBlockedByOcr(book)).toBe(false);
    expect(isExcludedFromSync(book)).toBe(false);
  });
});

describe('deriveNeedsOcr', () => {
  it('flags a scanned-PDF placeholder so the server enqueues an OCR job', () => {
    const book = makeBook({ ocrStatus: 'processing', metadata: meta(true) });
    expect(deriveNeedsOcr(book)).toBe(true);
  });

  it('does not flag a scanned book that is not (or no longer) a processing placeholder', () => {
    const failed = makeBook({ ocrStatus: 'failed', metadata: meta(true) });
    const promoted = makeBook({ metadata: meta(true) });
    expect(deriveNeedsOcr(failed)).toBe(false);
    expect(deriveNeedsOcr(promoted)).toBe(false);
  });

  it('never flags a searchable (non-scanned) PDF even if mistakenly marked processing', () => {
    const book = makeBook({ ocrStatus: 'processing', metadata: meta(false) });
    expect(deriveNeedsOcr(book)).toBe(false);
  });

  it('never flags a book with no OCR metadata', () => {
    expect(deriveNeedsOcr(makeBook())).toBe(false);
  });
});

describe('shouldMarkOcrPlaceholder', () => {
  it('marks a brand-new scanned import as a placeholder', () => {
    expect(shouldMarkOcrPlaceholder(true, false)).toBe(true);
  });

  it('does not mark when re-importing an already-known book', () => {
    expect(shouldMarkOcrPlaceholder(true, true)).toBe(false);
  });

  it('does not mark a searchable PDF or undefined verdict', () => {
    expect(shouldMarkOcrPlaceholder(false, false)).toBe(false);
    expect(shouldMarkOcrPlaceholder(undefined, false)).toBe(false);
  });
});

describe('reconcileOcrJob', () => {
  const job = (overrides: Partial<OcrJobStatusResult>): OcrJobStatusResult => ({
    bookHash: 'h1',
    status: 'pending',
    ...overrides,
  });

  it('promotes when done with a result key', () => {
    expect(reconcileOcrJob(job({ status: 'done', resultKey: 'u/_ocr_tmp/j1.pdf' }))).toEqual({
      kind: 'promote',
      resultKey: 'u/_ocr_tmp/j1.pdf',
    });
  });

  it('waits when done but the result key is missing', () => {
    expect(reconcileOcrJob(job({ status: 'done', resultKey: null }))).toEqual({ kind: 'none' });
  });

  it('degrades when failed', () => {
    expect(reconcileOcrJob(job({ status: 'failed' }))).toEqual({ kind: 'degrade' });
  });

  it('waits while pending or processing', () => {
    expect(reconcileOcrJob(job({ status: 'pending' }))).toEqual({ kind: 'none' });
    expect(reconcileOcrJob(job({ status: 'processing' }))).toEqual({ kind: 'none' });
  });

  it('waits when there is no job at all', () => {
    expect(reconcileOcrJob(undefined)).toEqual({ kind: 'none' });
  });
});

describe('getOcrPlaceholderHashes', () => {
  it('returns only the hashes of processing placeholders', () => {
    const library = [
      makeBook({ hash: 'a', ocrStatus: 'processing' }),
      makeBook({ hash: 'b' }),
      makeBook({ hash: 'c', ocrStatus: 'failed' }),
      makeBook({ hash: 'd', ocrStatus: 'processing' }),
    ];
    expect(getOcrPlaceholderHashes(library)).toEqual(['a', 'd']);
  });

  it('returns an empty list when there are no placeholders', () => {
    expect(getOcrPlaceholderHashes([makeBook({ hash: 'x' })])).toEqual([]);
  });
});
