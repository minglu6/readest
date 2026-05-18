import { describe, expect, it } from 'vitest';
import { serializeOPDSFeed, OPDS_MIME_FEED, type AcquisitionLinkInput } from '../../libs/opds';
import type { BookWithMetadata } from '../../libs/auth';

const mkBook = (overrides: Partial<BookWithMetadata>): BookWithMetadata =>
  ({
    id: 'a1d8e0c2-0000-0000-0000-000000000001',
    hash: 'deadbeef',
    format: 'PDF',
    title: 'Sample Book',
    author: 'Sample Author',
    fileKey: 'books/raw/deadbeef.pdf',
    fileSize: 1234,
    coverKey: null,
    uploadedAt: new Date('2026-05-18T07:30:00Z'),
    metadata: {
      bookId: 'a1d8e0c2-0000-0000-0000-000000000001',
      category: 'Reports',
      departments: ['HR'],
      secrecyLevel: 1,
      requiredRoles: null,
      description: 'A sample description',
      publishedAt: null,
    },
    ...overrides,
  }) as BookWithMetadata;

describe('serializeOPDSFeed', () => {
  it('emits an OPDS 2.0 JSON envelope', () => {
    const feed = serializeOPDSFeed({
      title: 'Sungrow Library',
      selfHref: '/opds/v1/feed',
      modified: new Date('2026-05-18T07:30:00Z'),
      acquisitionFor: () => ({ href: '/opds/v1/books/x/file', type: 'application/pdf' }),
      books: [],
    });
    expect(feed.metadata.title).toBe('Sungrow Library');
    expect(feed.metadata.modified).toBe('2026-05-18T07:30:00.000Z');
    expect(feed.links).toContainEqual({
      rel: 'self',
      href: '/opds/v1/feed',
      type: OPDS_MIME_FEED,
    });
    expect(feed.publications).toEqual([]);
  });

  it('emits empty publications array for an empty book list (AC: HTTP 200, publications: [])', () => {
    const feed = serializeOPDSFeed({
      title: 't',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: () => ({ href: '/x', type: 'application/pdf' }),
      books: [],
    });
    expect(feed.publications).toEqual([]);
    expect(Array.isArray(feed.publications)).toBe(true);
  });

  it('serializes one publication per book with title/author/identifier', () => {
    const book = mkBook({});
    const feed = serializeOPDSFeed({
      title: 'Library',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: (b) => ({ href: `/opds/v1/books/${b.id}/file`, type: 'application/pdf' }),
      books: [book],
    });
    expect(feed.publications).toHaveLength(1);
    const pub = feed.publications[0]!;
    expect(pub.metadata.title).toBe('Sample Book');
    expect(pub.metadata.author).toEqual([{ name: 'Sample Author' }]);
    expect(pub.metadata.identifier).toBe(book.id);
    expect(pub.metadata.description).toBe('A sample description');
  });

  it('omits author when null', () => {
    const feed = serializeOPDSFeed({
      title: 't',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: (b) => ({ href: `/x/${b.id}`, type: 'application/pdf' }),
      books: [mkBook({ author: null })],
    });
    expect(feed.publications[0]!.metadata.author).toBeUndefined();
  });

  it('embeds acquisition link with OPDS rel and correct type', () => {
    const acq: AcquisitionLinkInput = {
      href: '/opds/v1/books/X/file',
      type: 'application/pdf',
    };
    const feed = serializeOPDSFeed({
      title: 't',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: () => acq,
      books: [mkBook({})],
    });
    const links = feed.publications[0]!.links;
    expect(links).toContainEqual({
      rel: 'http://opds-spec.org/acquisition',
      href: '/opds/v1/books/X/file',
      type: 'application/pdf',
    });
  });

  it('maps PDF format to application/pdf and EPUB to application/epub+zip', () => {
    const types: string[] = [];
    serializeOPDSFeed({
      title: 't',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: (b) => {
        const t = b.format === 'EPUB' ? 'application/epub+zip' : 'application/pdf';
        types.push(t);
        return { href: `/x/${b.id}`, type: t };
      },
      books: [mkBook({ id: 'p', format: 'PDF' }), mkBook({ id: 'e', format: 'EPUB' })],
    });
    expect(types).toEqual(['application/pdf', 'application/epub+zip']);
  });

  it('emits valid JSON (round-trips through JSON.stringify/parse)', () => {
    const feed = serializeOPDSFeed({
      title: 'Library',
      selfHref: '/opds/v1/feed',
      modified: new Date('2026-05-18T07:30:00Z'),
      acquisitionFor: (b) => ({ href: `/opds/v1/books/${b.id}/file`, type: 'application/pdf' }),
      books: [mkBook({}), mkBook({ id: 'b2', title: 'Two' })],
    });
    const reparsed = JSON.parse(JSON.stringify(feed));
    expect(reparsed).toEqual(feed);
  });
});
