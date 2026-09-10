/**
 * Client-side scanned-PDF detection via pdfjs text-layer samples.
 * Used by BookFormDrawer before upload to set `needs_ocr`.
 */

import { detectScannedPdf, type PdfPageTextSample } from './pdf';

const SAMPLE_PAGE_LIMIT = 8;

interface PdfTextItem {
  str?: string;
}
interface PdfPageProxy {
  getTextContent(): Promise<{ items: PdfTextItem[] }>;
}
interface PdfDocumentProxy {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageProxy>;
  destroy?(): Promise<void>;
}
interface PdfjsModule {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: { data: Uint8Array }): { promise: Promise<PdfDocumentProxy> };
}

let pdfjsModule: PdfjsModule | null = null;

async function loadPdfjs(): Promise<PdfjsModule | null> {
  if (pdfjsModule) return pdfjsModule;
  try {
    const mod = (await import('pdfjs-dist')) as unknown as PdfjsModule;
    if (!mod.GlobalWorkerOptions.workerSrc) {
      mod.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
    }
    pdfjsModule = mod;
    return mod;
  } catch {
    return null;
  }
}

/**
 * Returns true when the PDF looks image-only / non-searchable.
 * On pdfjs failure → false (never auto-route unknown files into OCR).
 */
export async function isScannedPdfFile(file: File): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const lower = (file.name || '').toLowerCase();
  if (!lower.endsWith('.pdf') && file.type !== 'application/pdf') return false;

  const pdfjs = await loadPdfjs();
  if (!pdfjs) return false;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  let pdf: PdfDocumentProxy | null = null;
  try {
    pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    if (pageCount <= 0) return false;

    const indices: number[] = [];
    if (pageCount <= SAMPLE_PAGE_LIMIT) {
      for (let i = 0; i < pageCount; i++) indices.push(i);
    } else {
      // First, middle, last + evenly spaced samples.
      indices.push(0, Math.floor(pageCount / 2), pageCount - 1);
      const step = Math.max(1, Math.floor(pageCount / SAMPLE_PAGE_LIMIT));
      for (let i = step; i < pageCount && indices.length < SAMPLE_PAGE_LIMIT; i += step) {
        if (!indices.includes(i)) indices.push(i);
      }
    }

    const samples: PdfPageTextSample[] = [];
    for (const pageIndex of indices) {
      const page = await pdf.getPage(pageIndex + 1);
      const content = await page.getTextContent();
      let charCount = 0;
      for (const item of content.items) {
        if (typeof item.str === 'string') charCount += item.str.length;
      }
      samples.push({ pageIndex, charCount });
    }
    return detectScannedPdf(samples).isScanned;
  } catch {
    return false;
  } finally {
    try {
      await pdf?.destroy?.();
    } catch {
      // ignore
    }
  }
}
