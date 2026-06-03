// @vitest-environment node
/**
 * Tests for the client-side cover-extraction wrapper (`libs/coverExtract.ts`)
 * — only the format dispatch + the EPUB/CBZ path (which delegates to the
 * DOM-free pure parser). PDF rendering needs a real browser canvas + the pdfjs
 * worker, so it is intentionally NOT exercised here (it's a thin wrapper around
 * pdfjs verified manually in-browser).
 *
 * Pinned to the `node` environment: fflate's `zipSync` produces corrupt
 * archives under jsdom (a jsdom/undici interaction), and Node's `File` /
 * `Blob` (undici) satisfy `arrayBuffer()` end-to-end. `extractCover`'s
 * EPUB/CBZ branch never touches `document`, and the PDF branch short-circuits
 * to `null` when `document` is undefined — both safe under node.
 */
import { describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  COVER_EXTRACT_TIMEOUT,
  detectFormatFromFile,
  extractCover,
  extractCoverWithTimeout,
} from '../../libs/coverExtract';

/** Wrap zip bytes in a File via a plain ArrayBuffer (satisfies BlobPart typing). */
function u8ToFile(bytes: Uint8Array, name: string): File {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return new File([ab], name);
}

describe('detectFormatFromFile', () => {
  it('detects by extension', () => {
    expect(detectFormatFromFile(new File([], 'a.pdf'))).toBe('PDF');
    expect(detectFormatFromFile(new File([], 'a.epub'))).toBe('EPUB');
    expect(detectFormatFromFile(new File([], 'a.cbz'))).toBe('CBZ');
    expect(detectFormatFromFile(new File([], 'a.mobi'))).toBe('MOBI');
    expect(detectFormatFromFile(new File([], 'a.azw3'))).toBe('AZW3');
    expect(detectFormatFromFile(new File([], 'a.txt'))).toBe('UNKNOWN');
  });

  it('detects PDF/EPUB by mime when extension is missing', () => {
    expect(detectFormatFromFile(new File([], 'a', { type: 'application/pdf' }))).toBe('PDF');
    expect(detectFormatFromFile(new File([], 'a', { type: 'application/epub+zip' }))).toBe('EPUB');
  });
});

describe('extractCover (EPUB/CBZ + fallthrough)', () => {
  it('extracts an EPUB cover blob with the right type', async () => {
    const epub = zipSync({
      mimetype: strToU8('application/epub+zip'),
      'META-INF/container.xml': strToU8(
        '<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>',
      ),
      'content.opf': strToU8(
        '<package><manifest><item id="c" href="cover.png" media-type="image/png" properties="cover-image"/></manifest></package>',
      ),
      'cover.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    });
    const file = u8ToFile(epub, 'book.epub');
    const blob = await extractCover(file);
    expect(blob).not.toBeNull();
    expect(blob?.type).toBe('image/png');
  });

  it('extracts the first CBZ image as a blob', async () => {
    const cbz = zipSync({ '02.jpg': new Uint8Array([2]), '01.jpg': new Uint8Array([1]) });
    const file = u8ToFile(cbz, 'comic.cbz');
    const blob = await extractCover(file);
    expect(blob?.type).toBe('image/jpeg');
    expect(blob!.size).toBe(1);
  });

  it('returns null for unsupported formats (mobi / unknown)', async () => {
    expect(await extractCover(new File([new Uint8Array([1])], 'a.mobi'))).toBeNull();
    expect(await extractCover(new File([new Uint8Array([1])], 'a.txt'))).toBeNull();
  });

  it('returns null (never throws) on a corrupt epub', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'broken.epub');
    expect(await extractCover(file)).toBeNull();
  });
});

describe('extractCoverWithTimeout', () => {
  const file = new File([new Uint8Array([1])], 'huge.pdf');

  it('returns the timeout sentinel when extraction never resolves', async () => {
    // A scanned-PDF hang is modelled by an extractor that never settles.
    const neverResolves = vi.fn<(file: File) => Promise<Blob | null>>(
      () => new Promise<Blob | null>(() => {}),
    );
    const result = await extractCoverWithTimeout(file, 10, neverResolves);
    expect(result).toBe(COVER_EXTRACT_TIMEOUT);
    expect(neverResolves).toHaveBeenCalledOnce();
  });

  it('returns the extracted blob when it resolves before the timeout', async () => {
    const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' });
    const fast = vi.fn<(file: File) => Promise<Blob | null>>(() => Promise.resolve(blob));
    const result = await extractCoverWithTimeout(file, 5_000, fast);
    expect(result).toBe(blob);
  });

  it('returns null (not the sentinel) when extraction yields no cover', async () => {
    const empty = vi.fn<(file: File) => Promise<Blob | null>>(() => Promise.resolve(null));
    expect(await extractCoverWithTimeout(file, 5_000, empty)).toBeNull();
  });

  it('returns null (never throws) when extraction rejects', async () => {
    const boom = vi.fn<(file: File) => Promise<Blob | null>>(() =>
      Promise.reject(new Error('pdfjs exploded')),
    );
    expect(await extractCoverWithTimeout(file, 5_000, boom)).toBeNull();
  });
});

describe('batch skip semantics (simulated loop)', () => {
  // Mirrors the BooksListClient batch loop's success/skip/fail accounting so a
  // never-resolving extract is provably skipped *and* the batch continues to the
  // next book — the core robustness guarantee of this slice.
  it('skips a hanging book and still processes the rest', async () => {
    const blob = new Blob([new Uint8Array([9])], { type: 'image/jpeg' });
    const extractors: Array<(file: File) => Promise<Blob | null>> = [
      () => new Promise<Blob | null>(() => {}), // book 1 hangs
      () => Promise.resolve(blob), // book 2 succeeds
    ];
    let succeeded = 0;
    let skipped = 0;
    for (const extract of extractors) {
      const cover = await extractCoverWithTimeout(
        new File([new Uint8Array([1])], 'b.pdf'),
        10,
        extract,
      );
      if (cover === COVER_EXTRACT_TIMEOUT || cover === null) skipped++;
      else succeeded++;
    }
    expect(skipped).toBe(1);
    expect(succeeded).toBe(1);
  });
});
