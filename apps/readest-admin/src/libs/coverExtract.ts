/**
 * Client-only cover extraction.
 *
 * Runs in the browser inside `<BookFormDrawer />` BEFORE upload so we can use
 * the File object that's already in memory + browser-native canvas / pdfjs.
 * This sidesteps the Node-side "render a PDF page" native-dependency hole.
 *
 * Format dispatch:
 *   - PDF  → render page 1 to a canvas with `pdfjs-dist`, export a JPEG blob.
 *   - EPUB → zip → embedded cover image (shared pure parser, no DOM).
 *   - CBZ  → zip → first image (shared pure parser, no DOM).
 *   - MOBI / AZW3 / UNKNOWN → null (out of scope for this slice).
 *
 * Contract: never throws — any failure returns `null` so the upload still
 * proceeds without a cover. The server then stores no `coverKey`.
 */

import { extractCoverFromBytes } from './coverExtract.server';

/** Max rendered cover width in px — keeps the stored object small. */
const MAX_COVER_WIDTH = 600;
/** JPEG quality for the rendered PDF cover. */
const PDF_COVER_QUALITY = 0.82;

/**
 * Per-book extraction timeout (ms) for the batch cover-backfill. A single
 * pathological file — e.g. a 75MB scanned PDF that makes pdfjs hang — must not
 * stall the whole sequential batch. After this window the book is treated as
 * skipped and the loop moves on.
 */
export const COVER_EXTRACT_TIMEOUT_MS = 45_000;

/**
 * Hard size ceiling (bytes) for batch cover extraction. Files larger than this
 * are skipped up-front instead of fed to pdfjs — a huge scanned PDF can pin the
 * tab's memory before the timeout even fires, so a cheap byte-size predicate is
 * the first line of defence. The timeout above is the safety net for anything
 * under the ceiling that still misbehaves.
 *
 * Raised to 100MB to match the ~100MB book upload ceiling (next.config
 * `proxyClientMaxBodySize`) so large books still get a batch-extracted cover.
 * The per-file timeout above remains the guard against a pathological large PDF
 * pinning the tab.
 */
export const COVER_EXTRACT_MAX_BYTES = 100 * 1024 * 1024;

/** A unique sentinel so callers can distinguish a timeout from a `null` result. */
export const COVER_EXTRACT_TIMEOUT = Symbol('cover-extract-timeout');

/**
 * Copy bytes into a fresh, non-shared `ArrayBuffer`. fflate returns
 * `Uint8Array<ArrayBufferLike>` (the backing buffer could in principle be a
 * `SharedArrayBuffer`), which the DOM `BlobPart` type rejects. Copying through
 * a plain `ArrayBuffer` satisfies the type + guarantees a detached, safely
 * transferable buffer for the Blob.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

/** Map a File (by name / mime) to our internal format enum. */
export function detectFormatFromFile(file: File): string {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return 'PDF';
  if (lower.endsWith('.epub') || file.type === 'application/epub+zip') return 'EPUB';
  if (lower.endsWith('.cbz')) return 'CBZ';
  if (lower.endsWith('.mobi')) return 'MOBI';
  if (lower.endsWith('.azw3')) return 'AZW3';
  return 'UNKNOWN';
}

/**
 * Extract a cover image Blob from a book file, or `null` if none can be
 * produced. Safe to call on any file type — unsupported formats and parse
 * failures both resolve to `null`.
 */
export async function extractCover(file: File): Promise<Blob | null> {
  try {
    const format = detectFormatFromFile(file);
    if (format === 'PDF') {
      return await extractPdfCover(file);
    }
    if (format === 'EPUB' || format === 'CBZ') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const cover = extractCoverFromBytes(format, bytes);
      if (!cover) return null;
      return new Blob([toArrayBuffer(cover.bytes)], { type: cover.contentType });
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Race {@link extractCover} against a timeout so a single hanging file (a giant
 * scanned PDF that pdfjs can't render in bounded time) can't stall the batch.
 *
 * Resolves to:
 *   - a `Blob` on success,
 *   - `null` when extraction completes but yields no cover (unsupported / parse
 *     failure — same contract as `extractCover`),
 *   - the {@link COVER_EXTRACT_TIMEOUT} sentinel when the timeout fires first.
 *
 * Never throws. The timeout doesn't *cancel* the underlying pdfjs work (it can't
 * — pdfjs offers no abort here), but it frees the caller's loop to move on; the
 * orphaned work is GC'd with the document.
 *
 * @param timeoutMs override the default window (used by tests with a tiny value).
 * @param extract injectable extractor — defaults to {@link extractCover}; tests
 *   pass a never-resolving stub to exercise the timeout branch deterministically.
 */
export async function extractCoverWithTimeout(
  file: File,
  timeoutMs: number = COVER_EXTRACT_TIMEOUT_MS,
  extract: (file: File) => Promise<Blob | null> = extractCover,
): Promise<Blob | null | typeof COVER_EXTRACT_TIMEOUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<typeof COVER_EXTRACT_TIMEOUT>((resolve) => {
    timer = setTimeout(() => resolve(COVER_EXTRACT_TIMEOUT), timeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => extract(file))
        .catch(() => null),
      timeout,
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Render the first page of a PDF to a JPEG blob using pdfjs-dist.
 *
 * The worker is configured lazily on first use. `pdfjs-dist` ships an ESM
 * build + a separate worker entry; in a Next.js client bundle we point the
 * worker at the same versioned module via a URL so the bundler emits it.
 */
async function extractPdfCover(file: File): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const pdfjs = await loadPdfjs();
  if (!pdfjs) return null;

  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjs.getDocument({ data });
  let pdf: PdfDocumentProxy | null = null;
  try {
    pdf = await loadingTask.promise;
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = baseViewport.width > MAX_COVER_WIDTH ? MAX_COVER_WIDTH / baseViewport.width : 1;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    return await canvasToBlob(canvas);
  } catch {
    return null;
  } finally {
    // Best-effort cleanup of the pdfjs document worker handle.
    try {
      await pdf?.destroy?.();
    } catch {
      // ignore
    }
  }
}

/** Promise wrapper around the callback-style `canvas.toBlob`. */
function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', PDF_COVER_QUALITY);
  });
}

// --- pdfjs lazy loader -----------------------------------------------------

/** Minimal structural types for the slice of pdfjs we use (avoids `any`). */
interface PdfViewport {
  width: number;
  height: number;
}
interface PdfPageProxy {
  getViewport(opts: { scale: number }): PdfViewport;
  render(opts: {
    canvas: HTMLCanvasElement;
    canvasContext: CanvasRenderingContext2D;
    viewport: PdfViewport;
  }): { promise: Promise<void> };
}
interface PdfDocumentProxy {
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
    // Dynamic import keeps pdfjs out of the server bundle + lets Next emit the
    // worker chunk. We use the standard (non-legacy) ESM build, which targets
    // modern browsers — the only environment this client-only path runs in.
    const mod = (await import('pdfjs-dist')) as unknown as PdfjsModule;
    if (!mod.GlobalWorkerOptions.workerSrc) {
      // Point the worker at the package's bundled worker entry. `import.meta.url`
      // lets the bundler resolve the versioned asset URL.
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

export type { PdfDocumentProxy };
