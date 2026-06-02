// @vitest-environment node
/**
 * Unit tests for the pure object-key builders in `libs/storage.ts`. The
 * network-touching helpers (putObject / presign / …) need a live S3 client and
 * are covered by the route + integration tests; these two are pure string
 * functions so they get cheap direct coverage here.
 */
import { describe, expect, it } from 'vitest';
import { STORAGE_PREFIXES, coverObjectKey, rawObjectKey } from '../../libs/storage';

describe('rawObjectKey', () => {
  it('builds books/raw/<hash>.<ext> with a lower-case ext', () => {
    expect(rawObjectKey('abc123', 'EPUB')).toBe('books/raw/abc123.epub');
    expect(rawObjectKey('abc123', 'PDF')).toBe('books/raw/abc123.pdf');
  });
});

describe('coverObjectKey', () => {
  it('builds books/cover/<hash>.<ext>', () => {
    expect(coverObjectKey('abc123', 'jpg')).toBe('books/cover/abc123.jpg');
    expect(coverObjectKey('abc123', 'png')).toBe('books/cover/abc123.png');
  });
  it('normalizes leading dots + case', () => {
    expect(coverObjectKey('h', '.PNG')).toBe('books/cover/h.png');
  });
  it('falls back to jpg for an empty ext', () => {
    expect(coverObjectKey('h', '')).toBe('books/cover/h.jpg');
  });
  it('uses the books/cover prefix', () => {
    expect(STORAGE_PREFIXES.COVERS).toBe('books/cover');
  });
});
