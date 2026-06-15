// Pure, side-effect-free heuristics for deciding whether a PDF is a *scanned*
// (image-only, non-searchable) document and therefore a candidate for the
// server-side OCR queue.
//
// This file deliberately contains NO I/O and NO pdf.js dependency: the raw
// per-page text sampling is done inside `packages/foliate-js/pdf.js` (which
// owns the pdf.js handle and must not import app code), and the resulting
// cheap statistics are fed here for a verdict. Keeping the judgement pure
// makes it trivially unit-testable and keeps the package boundary clean.
//
// See task `06-15-pdf-ocr-searchable` PR1. Thresholds resolve the PRD's
// Open Question #1 with documented, conservative defaults.

/** Cheap per-sampled-page statistic produced by the PDF text-layer probe. */
export interface PdfPageTextSample {
  /** Zero-based physical page index that was sampled. */
  pageIndex: number;
  /** Number of text characters extracted from that page's text layer. */
  charCount: number;
}

export interface ScannedPdfOptions {
  /**
   * Minimum characters a single sampled page must yield to count as carrying
   * a real text layer. Pages below this floor are treated as image-only
   * (page numbers, stray OCR-less glyphs, watermarks rarely exceed it).
   */
  minCharsPerPage: number;
  /**
   * Fraction of sampled pages that must clear `minCharsPerPage` for the PDF to
   * be considered searchable. At or above this ratio → NOT scanned. Below it
   * → scanned (route to OCR).
   */
  textCoverageThreshold: number;
}

export const DEFAULT_SCANNED_PDF_OPTIONS: ScannedPdfOptions = {
  // ~half a line of CJK / a short English phrase. Empirically separates true
  // text layers from incidental glyphs on scanned pages.
  minCharsPerPage: 32,
  // Require at least half the sampled pages to carry text. Mixed PDFs (a few
  // scanned plates inside an otherwise digital book) stay out of the queue.
  textCoverageThreshold: 0.5,
};

export interface ScannedPdfResult {
  /** True → image-only / non-searchable → OCR candidate. */
  isScanned: boolean;
  /** True → at least one sampled page cleared the per-page character floor. */
  hasTextLayer: boolean;
  /** Fraction of sampled pages that cleared the per-page floor (0..1). */
  textCoverage: number;
  /** How many pages were actually sampled. */
  sampledPages: number;
  /** Total characters across all sampled pages (defensively clamped). */
  totalChars: number;
}

const sanitizeCharCount = (value: number): number =>
  Number.isFinite(value) && value > 0 ? value : 0;

/**
 * Decide whether a PDF is a scanned (image-only) document from cheap per-page
 * text-layer samples. Pure and deterministic.
 *
 * Conservative on uncertainty: an empty sample set is reported as NOT scanned
 * so an unknown/zero-page PDF is never auto-routed into the OCR queue.
 */
export const detectScannedPdf = (
  samples: PdfPageTextSample[],
  options: ScannedPdfOptions = DEFAULT_SCANNED_PDF_OPTIONS,
): ScannedPdfResult => {
  const sampledPages = samples.length;

  if (sampledPages === 0) {
    return {
      isScanned: false,
      hasTextLayer: false,
      textCoverage: 0,
      sampledPages: 0,
      totalChars: 0,
    };
  }

  let pagesWithText = 0;
  let totalChars = 0;
  for (const sample of samples) {
    const chars = sanitizeCharCount(sample.charCount);
    totalChars += chars;
    if (chars >= options.minCharsPerPage) {
      pagesWithText += 1;
    }
  }

  const textCoverage = pagesWithText / sampledPages;
  const hasTextLayer = pagesWithText > 0;
  const isScanned = textCoverage < options.textCoverageThreshold;

  return {
    isScanned,
    hasTextLayer,
    textCoverage,
    sampledPages,
    totalChars,
  };
};
