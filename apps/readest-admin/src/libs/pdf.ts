/**
 * Pure scanned-PDF heuristics (mirrors apps/readest-app/src/utils/pdf.ts).
 * No I/O — feed per-page character samples from pdfjs.
 */

export interface PdfPageTextSample {
  pageIndex: number;
  charCount: number;
}

export interface ScannedPdfOptions {
  minCharsPerPage: number;
  textCoverageThreshold: number;
}

export const DEFAULT_SCANNED_PDF_OPTIONS: ScannedPdfOptions = {
  minCharsPerPage: 32,
  textCoverageThreshold: 0.5,
};

export interface ScannedPdfResult {
  isScanned: boolean;
  hasTextLayer: boolean;
  textCoverage: number;
  sampledPages: number;
  totalChars: number;
}

const sanitizeCharCount = (value: number): number =>
  Number.isFinite(value) && value > 0 ? value : 0;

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
    if (chars >= options.minCharsPerPage) pagesWithText += 1;
  }

  const textCoverage = pagesWithText / sampledPages;
  return {
    isScanned: textCoverage < options.textCoverageThreshold,
    hasTextLayer: pagesWithText > 0,
    textCoverage,
    sampledPages,
    totalChars,
  };
};
