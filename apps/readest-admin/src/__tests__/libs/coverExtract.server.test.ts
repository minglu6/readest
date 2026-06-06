// @vitest-environment node
/**
 * Unit tests for the DOM-free cover-extraction helpers
 * (`libs/coverExtract.server.ts`). These cover the parts that run on BOTH the
 * browser (pre-upload) and the Node server (cover backfill):
 *
 *   - EPUB OPF parsing (EPUB3 `properties="cover-image"` + EPUB2 `<meta cover>`).
 *   - CBZ first-image selection (numeric-aware sort, junk filtering).
 *   - extension / media-type inference.
 *   - container.xml → OPF resolution + relative path resolution.
 *
 * Fixtures are built in-memory with fflate (`zipSync`) so the tests stay
 * hermetic — no sample-file bytes checked into the repo.
 */
import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  extractCbzCover,
  extractCoverFromBytes,
  extractEpubCover,
  findCoverPathFromOpf,
  findOpfPath,
  inferImageExt,
  resolveZipPath,
} from '../../libs/coverExtract.server';

/** Build an EPUB zip with a given OPF + cover layout. */
function buildEpub(opts: {
  opfPath?: string;
  opfXml: string;
  coverPath?: string;
  coverBytes?: Uint8Array;
  omitContainer?: boolean;
}): Uint8Array {
  const opfPath = opts.opfPath ?? 'OEBPS/content.opf';
  const files: Record<string, Uint8Array> = {
    mimetype: strToU8('application/epub+zip'),
    [opfPath]: strToU8(opts.opfXml),
  };
  if (!opts.omitContainer) {
    files['META-INF/container.xml'] = strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    );
  }
  if (opts.coverPath && opts.coverBytes) {
    files[opts.coverPath] = opts.coverBytes;
  }
  return zipSync(files);
}

const FAKE_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

describe('inferImageExt', () => {
  it('maps media-types to extensions', () => {
    expect(inferImageExt('image/jpeg')).toBe('jpg');
    expect(inferImageExt('image/png')).toBe('png');
    expect(inferImageExt('image/webp')).toBe('webp');
    expect(inferImageExt('image/svg+xml')).toBe('svg');
  });
  it('maps file paths to extensions', () => {
    expect(inferImageExt('OEBPS/images/cover.PNG')).toBe('png');
    expect(inferImageExt('cover.jpeg')).toBe('jpg');
    expect(inferImageExt('cover.webp')).toBe('webp');
  });
  it('falls back to jpg for unknown / missing input', () => {
    expect(inferImageExt(null)).toBe('jpg');
    expect(inferImageExt('')).toBe('jpg');
    expect(inferImageExt('cover.bin')).toBe('jpg');
  });
});

describe('resolveZipPath', () => {
  it('resolves relative hrefs against the base directory', () => {
    expect(resolveZipPath('OEBPS/content.opf', 'images/cover.png')).toBe('OEBPS/images/cover.png');
  });
  it('handles ../ traversal', () => {
    expect(resolveZipPath('OEBPS/sub/content.opf', '../images/cover.png')).toBe(
      'OEBPS/images/cover.png',
    );
  });
  it('handles a root-relative href', () => {
    expect(resolveZipPath('OEBPS/content.opf', '/cover.png')).toBe('cover.png');
  });
  it('strips fragments', () => {
    expect(resolveZipPath('content.opf', 'cover.png#x')).toBe('cover.png');
  });
});

describe('findOpfPath', () => {
  it('reads the rootfile full-path from container.xml', () => {
    const files = { 'META-INF/container.xml': buildContainerXml() };
    expect(findOpfPath(files)).toBe('OEBPS/content.opf');
  });
  it('returns null when container.xml is missing', () => {
    expect(findOpfPath({})).toBeNull();
  });
});

/** The container.xml bytes the default `buildEpub` layout writes. */
function buildContainerXml(): Uint8Array {
  const opfPath = 'OEBPS/content.opf';
  return strToU8(
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
}

describe('findCoverPathFromOpf', () => {
  it('finds an EPUB3 properties="cover-image" item', () => {
    const opf = `<package><manifest>
      <item id="x" href="text.xhtml" media-type="application/xhtml+xml"/>
      <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    </manifest></package>`;
    expect(findCoverPathFromOpf(opf, 'OEBPS/content.opf')).toBe('OEBPS/images/cover.png');
  });

  it('finds an EPUB2 <meta name="cover"> referenced item', () => {
    const opf = `<package>
      <metadata><meta name="cover" content="cover-id"/></metadata>
      <manifest>
        <item id="cover-id" href="cover.jpg" media-type="image/jpeg"/>
      </manifest>
    </package>`;
    expect(findCoverPathFromOpf(opf, 'content.opf')).toBe('cover.jpg');
  });

  it('handles reversed meta attribute order (content before name)', () => {
    const opf = `<package>
      <metadata><meta content="cid" name="cover"/></metadata>
      <manifest><item id="cid" href="c.png" media-type="image/png"/></manifest>
    </package>`;
    expect(findCoverPathFromOpf(opf, 'content.opf')).toBe('c.png');
  });

  it('falls back to an image item whose href mentions cover', () => {
    const opf = `<package><manifest>
      <item id="a" href="images/cover-page.jpg" media-type="image/jpeg"/>
    </manifest></package>`;
    expect(findCoverPathFromOpf(opf, 'content.opf')).toBe('images/cover-page.jpg');
  });

  it('returns null when there is no cover declaration', () => {
    const opf = `<package><manifest>
      <item id="a" href="text.xhtml" media-type="application/xhtml+xml"/>
    </manifest></package>`;
    expect(findCoverPathFromOpf(opf, 'content.opf')).toBeNull();
  });
});

describe('extractEpubCover', () => {
  it('extracts the EPUB3 cover bytes + infers png ext', () => {
    const epub = buildEpub({
      opfXml: `<package><manifest>
        <item id="cover-img" href="images/cover.png" media-type="image/png" properties="cover-image"/>
      </manifest></package>`,
      coverPath: 'OEBPS/images/cover.png',
      coverBytes: FAKE_PNG,
    });
    const cover = extractEpubCover(epub);
    expect(cover).not.toBeNull();
    expect(cover?.ext).toBe('png');
    expect(cover?.contentType).toBe('image/png');
    expect(Array.from(cover!.bytes)).toEqual(Array.from(FAKE_PNG));
  });

  it('resolves a percent-encoded OPF href to the raw (decoded) zip entry name', () => {
    // Real-world Sigil/Calibre EPUB2 quirk: the OPF href is URI-encoded
    // (`%E4%BD%8E…`) while the zip stores the entry under its decoded UTF-8
    // name (`封面.jpg`). The extractor must decode to find the bytes.
    const encodedHref = encodeURIComponent('封面.jpg'); // %E5%B0%81%E9%9D%A2.jpg
    const epub = buildEpub({
      opfPath: 'content.opf',
      opfXml: `<package>
        <metadata><meta name="cover" content="cover-id"/></metadata>
        <manifest>
          <item id="cover-id" href="images/${encodedHref}" media-type="image/jpeg"/>
        </manifest>
      </package>`,
      coverPath: 'images/封面.jpg',
      coverBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    });
    const cover = extractEpubCover(epub);
    expect(cover).not.toBeNull();
    expect(cover?.ext).toBe('jpg');
    expect(Array.from(cover!.bytes)).toEqual([0xff, 0xd8, 0xff, 0xe0]);
  });

  it('returns null when the cover item is declared but missing from the zip', () => {
    const epub = buildEpub({
      opfXml: `<package><manifest>
        <item id="cover-img" href="images/missing.png" media-type="image/png" properties="cover-image"/>
      </manifest></package>`,
    });
    expect(extractEpubCover(epub)).toBeNull();
  });

  it('returns null when container.xml is absent', () => {
    const epub = buildEpub({ opfXml: '<package/>', omitContainer: true });
    expect(extractEpubCover(epub)).toBeNull();
  });

  it('returns null for non-zip bytes (never throws)', () => {
    expect(extractEpubCover(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('extractCbzCover', () => {
  function buildCbz(files: Record<string, Uint8Array>): Uint8Array {
    return zipSync(files);
  }

  it('picks the first image by numeric-aware filename order', () => {
    const cbz = buildCbz({
      'page10.jpg': new Uint8Array([10]),
      'page2.jpg': new Uint8Array([2]),
      'page1.jpg': new Uint8Array([1]),
    });
    const cover = extractCbzCover(cbz);
    expect(cover).not.toBeNull();
    expect(cover?.ext).toBe('jpg');
    expect(Array.from(cover!.bytes)).toEqual([1]);
  });

  it('ignores __MACOSX junk + dotfiles + non-images', () => {
    const cbz = buildCbz({
      '__MACOSX/._page1.jpg': new Uint8Array([99]),
      '.DS_Store': new Uint8Array([0]),
      'comicinfo.xml': strToU8('<x/>'),
      '001.png': new Uint8Array([1]),
    });
    const cover = extractCbzCover(cbz);
    expect(cover?.ext).toBe('png');
    expect(Array.from(cover!.bytes)).toEqual([1]);
  });

  it('returns null when there are no image entries', () => {
    const cbz = buildCbz({ 'readme.txt': strToU8('hi') });
    expect(extractCbzCover(cbz)).toBeNull();
  });

  it('returns null for non-zip bytes', () => {
    expect(extractCbzCover(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('extractCoverFromBytes (dispatch)', () => {
  it('routes EPUB to the epub extractor', () => {
    const epub = buildEpub({
      opfXml: `<package><manifest>
        <item id="c" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>
      </manifest></package>`,
      coverPath: 'OEBPS/cover.jpg',
      coverBytes: new Uint8Array([7]),
    });
    expect(extractCoverFromBytes('EPUB', epub)?.ext).toBe('jpg');
  });

  it('routes CBZ to the cbz extractor', () => {
    const cbz = zipSync({ '1.png': new Uint8Array([1]) });
    expect(extractCoverFromBytes('CBZ', cbz)?.ext).toBe('png');
  });

  it('returns null for PDF (browser-only path) + unknown formats', () => {
    expect(extractCoverFromBytes('PDF', new Uint8Array([1]))).toBeNull();
    expect(extractCoverFromBytes('MOBI', new Uint8Array([1]))).toBeNull();
    expect(extractCoverFromBytes('UNKNOWN', new Uint8Array([1]))).toBeNull();
  });
});
