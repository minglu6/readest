/**
 * Cover extraction — DOM-free pure helpers.
 *
 * These functions parse the cover image out of EPUB / CBZ containers using
 * nothing but byte buffers + a zip reader (`fflate`). They contain zero DOM
 * or browser-only API references so they can run BOTH:
 *
 *   - in the browser (the `extractCover()` client wrapper in
 *     `coverExtract.ts`, called from `<BookFormDrawer />` before upload), and
 *   - on the Node server (the `POST /api/admin/books/:id/cover` backfill
 *     route, which re-reads an already-uploaded raw file from MinIO).
 *
 * PDF cover extraction is NOT here — it needs canvas rendering, which is a
 * browser-only path and lives in `coverExtract.ts`.
 *
 * Design constraint (Epic A / A2): never throw on a malformed book — every
 * function returns `null` so a bad upload still succeeds without a cover.
 */

import { unzipSync } from 'fflate';

/** The cover bytes plus enough metadata to build a MinIO object key. */
export interface ExtractedCover {
  bytes: Uint8Array;
  /** lower-case file extension without the dot, e.g. `jpg` / `png` / `webp`. */
  ext: string;
  /** best-effort MIME type for the HTTP content-type / blob type. */
  contentType: string;
}

/** Map a lower-case image extension to a MIME type. */
const IMAGE_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
};

const IMAGE_EXTENSIONS = Object.keys(IMAGE_EXT_TO_MIME);

/**
 * Infer the cover image extension from an entry path or declared media-type.
 * Falls back to `jpg` so we always have a usable object key.
 */
export function inferImageExt(pathOrMime: string | null | undefined): string {
  if (!pathOrMime) return 'jpg';
  const lower = pathOrMime.toLowerCase();
  // media-type form, e.g. "image/png"
  if (lower.startsWith('image/')) {
    const sub = lower.slice('image/'.length).split(';')[0]?.trim() ?? '';
    if (sub === 'jpeg') return 'jpg';
    if (sub === 'svg+xml') return 'svg';
    if (IMAGE_EXTENSIONS.includes(sub)) return sub;
    return 'jpg';
  }
  // path / filename form, e.g. "OEBPS/images/cover.png"
  const dot = lower.lastIndexOf('.');
  if (dot >= 0) {
    const ext = lower.slice(dot + 1);
    if (ext === 'jpeg') return 'jpg';
    if (IMAGE_EXTENSIONS.includes(ext)) return ext;
  }
  return 'jpg';
}

/** Build an `ExtractedCover` from raw bytes + a source path/mime hint. */
function makeCover(bytes: Uint8Array, pathOrMime: string | null | undefined): ExtractedCover {
  const ext = inferImageExt(pathOrMime);
  const contentType = IMAGE_EXT_TO_MIME[ext] ?? 'image/jpeg';
  return { bytes, ext, contentType };
}

/** Decode a zip entry buffer to UTF-8 text. */
function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/**
 * Look up a zip entry by an OPF-resolved path, tolerating percent-encoding.
 *
 * OPF `href` attributes are URIs, so a non-ASCII filename is frequently
 * percent-encoded there (e.g. Sigil/Calibre emit
 * `href="images/%E4%BD%8E...jpg"`), while the actual zip entry name is the
 * raw/decoded UTF-8 string (`images/低智商犯罪.jpg`). A naive `files[path]`
 * lookup then misses and the cover silently drops to `null`. We try the path
 * as-resolved first, then a `decodeURIComponent` fallback. `decodeURIComponent`
 * can throw on a malformed `%` sequence, so it's guarded to preserve the
 * never-throw contract of this module.
 */
function lookupZipEntry(files: Record<string, Uint8Array>, path: string): Uint8Array | undefined {
  const direct = files[path];
  if (direct) return direct;
  try {
    const decoded = decodeURIComponent(path);
    if (decoded !== path) return files[decoded];
  } catch {
    // Malformed escape sequence — fall through to undefined.
  }
  return undefined;
}

/**
 * Resolve a relative href against the directory of a base path. Mirrors the
 * subset of URL resolution that EPUB OPF references need (no scheme, no `..`
 * beyond the package root in practice). Kept dependency-free so it runs on
 * both client + server.
 */
export function resolveZipPath(basePath: string, href: string): string {
  // Strip any fragment / query from the href.
  const cleanHref = href.split('#')[0]?.split('?')[0] ?? href;
  if (cleanHref.startsWith('/')) return cleanHref.replace(/^\/+/, '');
  const baseDir = basePath.includes('/') ? basePath.slice(0, basePath.lastIndexOf('/')) : '';
  const segments = (baseDir ? `${baseDir}/${cleanHref}` : cleanHref).split('/');
  const out: string[] = [];
  for (const seg of segments) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

/**
 * Find the OPF (package document) path from `META-INF/container.xml`.
 * Returns `null` when the container is missing / malformed.
 */
export function findOpfPath(files: Record<string, Uint8Array>): string | null {
  const containerBytes = files['META-INF/container.xml'];
  if (!containerBytes) return null;
  const xml = decodeText(containerBytes);
  // <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  const match = xml.match(/<rootfile\b[^>]*\bfull-path\s*=\s*["']([^"']+)["']/i);
  return match?.[1] ?? null;
}

/**
 * Locate the cover image manifest entry inside an OPF document and return its
 * (resolved) zip path. Handles both EPUB3 (`properties="cover-image"`) and
 * EPUB2 (`<meta name="cover" content="id"/>` → manifest item by id).
 *
 * Returns `null` when no cover declaration is found.
 */
export function findCoverPathFromOpf(opfXml: string, opfPath: string): string | null {
  // EPUB3: <item ... properties="cover-image" href="..."/>
  const ep3 = matchManifestItem(opfXml, (attrs) =>
    /(^|\s)cover-image(\s|$)/i.test(attrs.properties ?? ''),
  );
  if (ep3?.href) return resolveZipPath(opfPath, ep3.href);

  // EPUB2: <meta name="cover" content="cover-id"/> → manifest item id=cover-id
  const metaCover = opfXml.match(
    /<meta\b[^>]*\bname\s*=\s*["']cover["'][^>]*\bcontent\s*=\s*["']([^"']+)["']/i,
  );
  const coverId =
    metaCover?.[1] ??
    opfXml.match(
      /<meta\b[^>]*\bcontent\s*=\s*["']([^"']+)["'][^>]*\bname\s*=\s*["']cover["']/i,
    )?.[1];
  if (coverId) {
    const item = matchManifestItem(opfXml, (attrs) => attrs.id === coverId);
    if (item?.href) return resolveZipPath(opfPath, item.href);
  }

  // Last-ditch heuristic: a manifest image item whose id/href mentions "cover".
  const heuristic = matchManifestItem(
    opfXml,
    (attrs) =>
      (attrs['media-type'] ?? '').startsWith('image/') &&
      /cover/i.test(`${attrs.id ?? ''} ${attrs.href ?? ''}`),
  );
  if (heuristic?.href) return resolveZipPath(opfPath, heuristic.href);

  return null;
}

type ManifestAttrs = Record<string, string>;

/** Parse the attributes of a single `<item .../>` tag. */
function parseItemAttrs(tag: string): ManifestAttrs {
  const attrs: ManifestAttrs = {};
  const re = /([\w:-]+)\s*=\s*["']([^"']*)["']/g;
  let m: RegExpExecArray | null = re.exec(tag);
  while (m !== null) {
    const key = m[1];
    const value = m[2];
    if (key !== undefined && value !== undefined) attrs[key.toLowerCase()] = value;
    m = re.exec(tag);
  }
  return attrs;
}

/** Scan every `<item>` in an OPF manifest, returning the first match. */
function matchManifestItem(
  opfXml: string,
  predicate: (attrs: ManifestAttrs) => boolean,
): ManifestAttrs | null {
  const re = /<item\b[^>]*>/gi;
  let m: RegExpExecArray | null = re.exec(opfXml);
  while (m !== null) {
    const attrs = parseItemAttrs(m[0]);
    if (predicate(attrs)) return attrs;
    m = re.exec(opfXml);
  }
  return null;
}

/**
 * Extract the cover image from EPUB bytes (a zip).
 *
 * Pipeline: container.xml → OPF path → cover manifest item → image bytes.
 * Returns `null` on any failure (not a zip, no container, no cover item, …).
 */
export function extractEpubCover(epubBytes: Uint8Array): ExtractedCover | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(epubBytes);
  } catch {
    return null;
  }
  const opfPath = findOpfPath(files);
  if (!opfPath) return null;
  const opfBytes = files[opfPath];
  if (!opfBytes) return null;
  const coverPath = findCoverPathFromOpf(decodeText(opfBytes), opfPath);
  if (!coverPath) return null;
  // Tolerate percent-encoded OPF hrefs (non-ASCII filenames) vs the raw zip
  // entry name — see `lookupZipEntry`.
  const coverBytes = lookupZipEntry(files, coverPath);
  if (!coverBytes) return null;
  return makeCover(coverBytes, coverPath);
}

/**
 * Pick the first image (lexicographically by path) from a CBZ archive.
 *
 * CBZ has no manifest — comic readers display pages in filename order, so the
 * "first" page is the natural cover. We sort with a numeric-aware comparator so
 * `page2.jpg` sorts before `page10.jpg`.
 *
 * Returns `null` when the archive has no image entries.
 */
export function extractCbzCover(cbzBytes: Uint8Array): ExtractedCover | null {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(cbzBytes);
  } catch {
    return null;
  }
  const imagePaths = Object.keys(files).filter((p) => {
    // Skip directory placeholders + macOS resource-fork junk.
    if (p.endsWith('/')) return false;
    if (p.includes('__MACOSX/') || p.split('/').pop()?.startsWith('.')) return false;
    const ext = p.slice(p.lastIndexOf('.') + 1).toLowerCase();
    return IMAGE_EXTENSIONS.includes(ext) && ext !== 'svg';
  });
  if (imagePaths.length === 0) return null;
  imagePaths.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const first = imagePaths[0];
  if (!first) return null;
  const bytes = files[first];
  if (!bytes) return null;
  return makeCover(bytes, first);
}

/**
 * Dispatch by format for the zip-based (DOM-free) formats. PDF is handled by
 * the browser-only path in `coverExtract.ts` and returns `null` here.
 */
export function extractCoverFromBytes(format: string, bytes: Uint8Array): ExtractedCover | null {
  switch (format.toUpperCase()) {
    case 'EPUB':
      return extractEpubCover(bytes);
    case 'CBZ':
      return extractCbzCover(bytes);
    default:
      return null;
  }
}
