import { describe, it, expect } from 'vitest';
import { DEFAULT_SCANNED_PDF_OPTIONS, detectScannedPdf, type PdfPageTextSample } from '@/utils/pdf';

const samples = (...charCounts: number[]): PdfPageTextSample[] =>
  charCounts.map((charCount, pageIndex) => ({ pageIndex, charCount }));

describe('detectScannedPdf', () => {
  it('treats a text-rich PDF as not scanned (has a real text layer)', () => {
    const result = detectScannedPdf(samples(1200, 980, 1500, 1100, 1300));

    expect(result.isScanned).toBe(false);
    expect(result.hasTextLayer).toBe(true);
    expect(result.textCoverage).toBe(1);
    expect(result.sampledPages).toBe(5);
    expect(result.totalChars).toBe(1200 + 980 + 1500 + 1100 + 1300);
  });

  it('flags an empty / image-only PDF as scanned', () => {
    const result = detectScannedPdf(samples(0, 0, 0, 0, 0));

    expect(result.isScanned).toBe(true);
    expect(result.hasTextLayer).toBe(false);
    expect(result.textCoverage).toBe(0);
    expect(result.totalChars).toBe(0);
  });

  it('flags a PDF whose pages carry only stray noise below the per-page floor as scanned', () => {
    // A few stray OCR-less glyphs / page numbers per page — all under the
    // MIN_CHARS_PER_PAGE floor — must still be judged a scan.
    const result = detectScannedPdf(samples(3, 1, 5, 2, 4));

    expect(result.isScanned).toBe(true);
    expect(result.hasTextLayer).toBe(false);
    expect(result.textCoverage).toBe(0);
  });

  it('does not flag as scanned when most pages clear the per-page floor', () => {
    // 4 of 5 sampled pages have a real text layer → coverage 0.8 > threshold.
    const result = detectScannedPdf(samples(500, 600, 700, 800, 2));

    expect(result.isScanned).toBe(false);
    expect(result.hasTextLayer).toBe(true);
    expect(result.textCoverage).toBeCloseTo(0.8);
  });

  it('flags as scanned at the boundary when too few pages clear the floor', () => {
    // Only 1 of 5 sampled pages has text → coverage 0.2. With the default
    // 0.5 coverage threshold that is below the bar → scanned.
    const result = detectScannedPdf(samples(900, 1, 0, 2, 3));

    expect(result.isScanned).toBe(true);
    expect(result.hasTextLayer).toBe(true); // a text layer exists, just sparse
    expect(result.textCoverage).toBeCloseTo(0.2);
  });

  it('respects the exact coverage threshold boundary (>= passes)', () => {
    // Exactly at the threshold should NOT be considered scanned.
    const result = detectScannedPdf(samples(900, 900, 1, 1), {
      ...DEFAULT_SCANNED_PDF_OPTIONS,
      textCoverageThreshold: 0.5,
    });

    expect(result.textCoverage).toBeCloseTo(0.5);
    expect(result.isScanned).toBe(false);
  });

  it('honours a custom per-page character floor', () => {
    // With a high floor, pages that would normally count as text fall below it.
    const result = detectScannedPdf(samples(40, 40, 40, 40, 40), {
      ...DEFAULT_SCANNED_PDF_OPTIONS,
      minCharsPerPage: 100,
    });

    expect(result.isScanned).toBe(true);
    expect(result.textCoverage).toBe(0);
  });

  it('returns a not-scanned, no-text-layer result for an empty sample set', () => {
    // No pages sampled (e.g. zero-page or failed sampling) — be conservative
    // and do NOT route an unknown PDF into the OCR queue.
    const result = detectScannedPdf([]);

    expect(result.isScanned).toBe(false);
    expect(result.hasTextLayer).toBe(false);
    expect(result.sampledPages).toBe(0);
    expect(result.totalChars).toBe(0);
    expect(result.textCoverage).toBe(0);
  });

  it('ignores negative / non-finite char counts defensively', () => {
    const result = detectScannedPdf([
      { pageIndex: 0, charCount: Number.NaN },
      { pageIndex: 1, charCount: -50 },
      { pageIndex: 2, charCount: 900 },
    ]);

    expect(result.totalChars).toBe(900);
    expect(result.textCoverage).toBeCloseTo(1 / 3);
    expect(result.isScanned).toBe(true);
  });
});
