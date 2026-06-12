import { describe, it, expect } from 'vitest';
import {
  createBookFilter,
  bookInCollection,
  filterBooksByCollection,
  deriveCollections,
  bookHasTag,
  filterBooksByTag,
  deriveTags,
  getProgressPercentage,
  getContinueReadingBooks,
  getFeaturedBooks,
  getLatestUploadedBooks,
  shouldShowDiscovery,
  deriveDiscoveryRails,
  FEATURED_RAIL_MIN_BOOKS,
} from '@/app/library/utils/libraryUtils';
import { Book } from '@/types/book';
import { LibraryGroupByType } from '@/types/settings';
import { BookMetadata } from '@/libs/document';

/**
 * Tests for the B4b discovery / collection helpers added to libraryUtils:
 * - createBookFilter collection-name matching
 * - bookInCollection / filterBooksByCollection
 * - deriveCollections
 * - getProgressPercentage / getContinueReadingBooks
 * - getFeaturedBooks / getLatestUploadedBooks
 */

const createMockBook = (
  overrides: Partial<Omit<Book, 'metadata'> & { metadata?: Partial<BookMetadata> }> = {},
): Book => ({
  hash: `hash-${Math.random().toString(36).substr(2, 9)}`,
  format: 'EPUB',
  title: 'Test Book',
  author: 'Test Author',
  createdAt: Date.now(),
  updatedAt: Date.now(),
  ...overrides,
  metadata: { ...overrides.metadata } as BookMetadata,
});

describe('createBookFilter — collection names', () => {
  it('should match a book by its collection name (substring / invalid regex path)', () => {
    const filter = createBookFilter('[Cao'); // invalid regex => substring path
    const book = createMockBook({
      title: 'Unrelated Title',
      author: 'Unrelated Author',
      collections: [{ name: '[Cao Laoshi]', isFeatured: false }],
    });
    expect(filter(book)).toBe(true);
  });

  it('should match a book by its collection name (regex path)', () => {
    const filter = createBookFilter('Recommended');
    const book = createMockBook({
      title: 'Unrelated Title',
      collections: [{ name: 'Recommended', isFeatured: true }],
    });
    expect(filter(book)).toBe(true);
  });

  it('should not match when no collection name contains the query', () => {
    const filter = createBookFilter('Missing');
    const book = createMockBook({
      title: 'Title',
      author: 'Author',
      collections: [{ name: 'Other', isFeatured: false }],
    });
    expect(filter(book)).toBeFalsy();
  });

  it('should handle books without collections', () => {
    const filter = createBookFilter('Anything');
    const book = createMockBook({ title: 'Plain', author: 'Plain' });
    expect(filter(book)).toBeFalsy();
  });
});

describe('bookInCollection', () => {
  it('should return true when the book belongs to the collection', () => {
    const book = createMockBook({ collections: [{ name: 'A', isFeatured: false }] });
    expect(bookInCollection(book, 'A')).toBe(true);
  });

  it('should return false when the book does not belong', () => {
    const book = createMockBook({ collections: [{ name: 'A', isFeatured: false }] });
    expect(bookInCollection(book, 'B')).toBe(false);
  });

  it('should return false when collections is undefined', () => {
    const book = createMockBook();
    expect(bookInCollection(book, 'A')).toBe(false);
  });
});

describe('filterBooksByCollection', () => {
  it('should keep only books in the collection and drop deleted ones', () => {
    const books = [
      createMockBook({ hash: '1', collections: [{ name: 'A', isFeatured: false }] }),
      createMockBook({ hash: '2', collections: [{ name: 'B', isFeatured: false }] }),
      createMockBook({
        hash: '3',
        deletedAt: Date.now(),
        collections: [{ name: 'A', isFeatured: false }],
      }),
    ];
    const result = filterBooksByCollection(books, 'A');
    expect(result.map((b) => b.hash)).toEqual(['1']);
  });
});

describe('deriveCollections', () => {
  it('should aggregate collection memberships into name-keyed summaries with counts', () => {
    const books = [
      createMockBook({ collections: [{ name: 'A', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'A', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'B', isFeatured: false }] }),
    ];
    const result = deriveCollections(books);
    const a = result.find((c) => c.name === 'A');
    const b = result.find((c) => c.name === 'B');
    expect(a?.count).toBe(2);
    expect(b?.count).toBe(1);
  });

  it('should mark a collection featured if any membership is featured', () => {
    const books = [
      createMockBook({ collections: [{ name: 'A', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'A', isFeatured: true }] }),
    ];
    const [a] = deriveCollections(books);
    expect(a?.isFeatured).toBe(true);
  });

  it('should sort featured-first, then by descending count, then by name', () => {
    const books = [
      createMockBook({ collections: [{ name: 'Plain', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'Plain', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'Star', isFeatured: true }] }),
      createMockBook({ collections: [{ name: 'Alpha', isFeatured: false }] }),
    ];
    const result = deriveCollections(books);
    expect(result[0]?.name).toBe('Star'); // featured first
    // Among non-featured: Plain (count 2) before Alpha (count 1)
    expect(result[1]?.name).toBe('Plain');
    expect(result[2]?.name).toBe('Alpha');
  });

  it('should ignore deleted books and empty names', () => {
    const books = [
      createMockBook({ deletedAt: Date.now(), collections: [{ name: 'A', isFeatured: false }] }),
      createMockBook({ collections: [{ name: '', isFeatured: false }] }),
      createMockBook({ collections: [{ name: 'B', isFeatured: false }] }),
    ];
    const result = deriveCollections(books);
    expect(result.map((c) => c.name)).toEqual(['B']);
  });

  it('should return empty array when no collections present', () => {
    const books = [createMockBook(), createMockBook()];
    expect(deriveCollections(books)).toEqual([]);
  });
});

describe('bookHasTag', () => {
  it('should return true when the book carries the tag', () => {
    const book = createMockBook({ tags: ['Sci-Fi', 'Favourites'] });
    expect(bookHasTag(book, 'Favourites')).toBe(true);
  });

  it('should return false when the book lacks the tag', () => {
    const book = createMockBook({ tags: ['Sci-Fi'] });
    expect(bookHasTag(book, 'Favourites')).toBe(false);
  });

  it('should return false when tags is undefined', () => {
    const book = createMockBook();
    expect(bookHasTag(book, 'Favourites')).toBe(false);
  });
});

describe('filterBooksByTag', () => {
  it('should keep only books with the tag and drop deleted ones', () => {
    const books = [
      createMockBook({ hash: '1', tags: ['A'] }),
      createMockBook({ hash: '2', tags: ['B'] }),
      createMockBook({ hash: '3', tags: ['A', 'B'] }),
      createMockBook({ hash: '4', deletedAt: Date.now(), tags: ['A'] }),
    ];
    const result = filterBooksByTag(books, 'A');
    expect(result.map((b) => b.hash)).toEqual(['1', '3']);
  });
});

describe('deriveTags', () => {
  it('should aggregate tag memberships into name-keyed summaries with counts', () => {
    const books = [
      createMockBook({ tags: ['A', 'B'] }),
      createMockBook({ tags: ['A'] }),
      createMockBook({ tags: ['B'] }),
    ];
    const result = deriveTags(books);
    const a = result.find((t) => t.name === 'A');
    const b = result.find((t) => t.name === 'B');
    expect(a?.count).toBe(2);
    expect(b?.count).toBe(2);
  });

  it('should sort alphabetically by name', () => {
    const books = [
      createMockBook({ tags: ['Zebra'] }),
      createMockBook({ tags: ['Apple'] }),
      createMockBook({ tags: ['Mango'] }),
    ];
    const result = deriveTags(books);
    expect(result.map((t) => t.name)).toEqual(['Apple', 'Mango', 'Zebra']);
  });

  it('should ignore deleted books and empty / whitespace tags', () => {
    const books = [
      createMockBook({ deletedAt: Date.now(), tags: ['A'] }),
      createMockBook({ tags: ['', '  '] }),
      createMockBook({ tags: ['B'] }),
    ];
    const result = deriveTags(books);
    expect(result.map((t) => t.name)).toEqual(['B']);
  });

  it('should trim tag names when counting', () => {
    const books = [createMockBook({ tags: ['  Spaced  '] }), createMockBook({ tags: ['Spaced'] })];
    const result = deriveTags(books);
    expect(result).toEqual([{ name: 'Spaced', count: 2 }]);
  });

  it('should return empty array when no tags present', () => {
    const books = [createMockBook(), createMockBook()];
    expect(deriveTags(books)).toEqual([]);
  });
});

describe('getProgressPercentage', () => {
  it('should return null when no progress', () => {
    expect(getProgressPercentage(createMockBook())).toBeNull();
  });

  it('should return 100 when total is 1', () => {
    expect(getProgressPercentage(createMockBook({ progress: [1, 1] }))).toBe(100);
  });

  it('should compute a rounded percentage', () => {
    expect(getProgressPercentage(createMockBook({ progress: [1, 3] }))).toBe(33);
  });

  it('should clamp to 0..100', () => {
    expect(getProgressPercentage(createMockBook({ progress: [10, 5] }))).toBe(100);
  });
});

describe('getContinueReadingBooks', () => {
  it('should include books with reading status', () => {
    const books = [
      createMockBook({ hash: '1', readingStatus: 'reading' }),
      createMockBook({ hash: '2', readingStatus: 'unread' }),
      createMockBook({ hash: '3', readingStatus: 'finished' }),
    ];
    const result = getContinueReadingBooks(books);
    expect(result.map((b) => b.hash)).toEqual(['1']);
  });

  it('should include books with partial progress and no explicit status', () => {
    const books = [
      createMockBook({ hash: '1', progress: [1, 2] }), // 50%
      createMockBook({ hash: '2', progress: [0, 2] }), // 0% — not started
      createMockBook({ hash: '3', progress: [2, 2] }), // 100% — done
    ];
    const result = getContinueReadingBooks(books);
    expect(result.map((b) => b.hash)).toEqual(['1']);
  });

  it('should sort by most recently updated and respect the limit', () => {
    const books = [
      createMockBook({ hash: 'old', readingStatus: 'reading', updatedAt: 1000 }),
      createMockBook({ hash: 'new', readingStatus: 'reading', updatedAt: 3000 }),
      createMockBook({ hash: 'mid', readingStatus: 'reading', updatedAt: 2000 }),
    ];
    const result = getContinueReadingBooks(books, 2);
    expect(result.map((b) => b.hash)).toEqual(['new', 'mid']);
  });

  it('should exclude deleted books', () => {
    const books = [createMockBook({ hash: '1', readingStatus: 'reading', deletedAt: Date.now() })];
    expect(getContinueReadingBooks(books)).toEqual([]);
  });
});

describe('getFeaturedBooks', () => {
  it('should keep only books with a featured membership', () => {
    const books = [
      createMockBook({ hash: '1', collections: [{ name: 'A', isFeatured: true }] }),
      createMockBook({ hash: '2', collections: [{ name: 'B', isFeatured: false }] }),
      createMockBook({ hash: '3' }),
    ];
    const result = getFeaturedBooks(books);
    expect(result.map((b) => b.hash)).toEqual(['1']);
  });

  it('should sort by most recently updated and respect the limit', () => {
    const books = [
      createMockBook({
        hash: 'old',
        updatedAt: 1000,
        collections: [{ name: 'A', isFeatured: true }],
      }),
      createMockBook({
        hash: 'new',
        updatedAt: 2000,
        collections: [{ name: 'A', isFeatured: true }],
      }),
    ];
    const result = getFeaturedBooks(books, 1);
    expect(result.map((b) => b.hash)).toEqual(['new']);
  });
});

describe('getLatestUploadedBooks', () => {
  it('should keep only uploaded books, newest first', () => {
    const books = [
      createMockBook({ hash: 'a', uploadedAt: 1000 }),
      createMockBook({ hash: 'b', uploadedAt: 3000 }),
      createMockBook({ hash: 'c' }), // not uploaded
      createMockBook({ hash: 'd', uploadedAt: 2000 }),
    ];
    const result = getLatestUploadedBooks(books);
    expect(result.map((b) => b.hash)).toEqual(['b', 'd', 'a']);
  });

  it('should respect the limit', () => {
    const books = [
      createMockBook({ hash: 'a', uploadedAt: 1000 }),
      createMockBook({ hash: 'b', uploadedAt: 2000 }),
      createMockBook({ hash: 'c', uploadedAt: 3000 }),
    ];
    expect(getLatestUploadedBooks(books, 2).map((b) => b.hash)).toEqual(['c', 'b']);
  });

  it('should exclude deleted books', () => {
    const books = [createMockBook({ hash: 'a', uploadedAt: 1000, deletedAt: Date.now() })];
    expect(getLatestUploadedBooks(books)).toEqual([]);
  });
});

describe('shouldShowDiscovery', () => {
  const base = {
    queryTerm: '',
    group: '',
    collection: '',
    tag: '',
    status: '',
    shelf: false,
    groupBy: LibraryGroupByType.Group,
  };

  it('should show in the default folder (Group) view — the app default', () => {
    expect(shouldShowDiscovery({ ...base, groupBy: LibraryGroupByType.Group })).toBe(true);
  });

  it('should show in the flat (None) view', () => {
    expect(shouldShowDiscovery({ ...base, groupBy: LibraryGroupByType.None })).toBe(true);
  });

  it('should hide when an explicit Series grouping is active', () => {
    expect(shouldShowDiscovery({ ...base, groupBy: LibraryGroupByType.Series })).toBe(false);
  });

  it('should hide when an explicit Author grouping is active', () => {
    expect(shouldShowDiscovery({ ...base, groupBy: LibraryGroupByType.Author })).toBe(false);
  });

  it('should hide when a search query is active', () => {
    expect(shouldShowDiscovery({ ...base, queryTerm: 'moby' })).toBe(false);
  });

  it('should hide when drilled into a specific group', () => {
    expect(shouldShowDiscovery({ ...base, group: 'group-id' })).toBe(false);
  });

  it('should hide when a collection filter is active', () => {
    expect(shouldShowDiscovery({ ...base, collection: 'Recommended' })).toBe(false);
  });

  it('should hide when a personal-booklist (tag) filter is active', () => {
    expect(shouldShowDiscovery({ ...base, tag: 'Favourites' })).toBe(false);
  });
});

describe('deriveDiscoveryRails (cross-rail de-dup)', () => {
  it('Continue Reading wins over Featured, but Recently Added is a fixed shop-window that still lists the book', () => {
    // One book qualifies for all three rails at once: in progress, admin-featured
    // (in a >=3 collection), and freshly uploaded. Continue Reading wins over the
    // Featured pass (the book does NOT also render as a Featured card). But
    // 「最新上架」 is a FIXED shop window listing every uploaded catalog book, so the
    // book intentionally ALSO appears there (product requirement 2026-06: the
    // shelf must always show all on-shelf books regardless of read progress).
    const shared = createMockBook({
      hash: 'shared',
      title: 'Everywhere Book',
      progress: [30, 100],
      uploadedAt: 1000,
      collections: [{ name: 'Editors', isFeatured: true }],
    });
    const filler = [1, 2].map((n) =>
      createMockBook({
        hash: `filler-${n}`,
        title: `Filler ${n}`,
        uploadedAt: 500 + n,
        collections: [{ name: 'Editors', isFeatured: true }],
      }),
    );

    const rails = deriveDiscoveryRails([shared, ...filler]);

    expect(rails.continueReading.map((b) => b.hash)).toContain('shared');
    const featuredHashes = rails.featuredGroups.flatMap(([, books]) => books.map((b) => b.hash));
    // Continue Reading still wins over Featured — not double-shown as a Featured card.
    expect(featuredHashes).not.toContain('shared');
    // 「最新上架」 fixed shop-window lists ALL uploaded books, so the in-progress one appears here too.
    expect(rails.latestUploaded.map((b) => b.hash)).toContain('shared');
    expect(rails.renderedHashes.has('shared')).toBe(true);
  });

  it('renders a multi-featured-collection book in only its first featured group', () => {
    // Three books all share collection "A"; the first also belongs to "B". The
    // shared book must appear once (in group A), not duplicated into B. (B only
    // has the one book so it would be dropped anyway, but the key assertion is the
    // book is not double-counted.)
    const a1 = createMockBook({
      hash: 'a1',
      uploadedAt: 30,
      collections: [
        { name: 'A', isFeatured: true },
        { name: 'B', isFeatured: true },
      ],
    });
    const a2 = createMockBook({
      hash: 'a2',
      uploadedAt: 20,
      collections: [{ name: 'A', isFeatured: true }],
    });
    const a3 = createMockBook({
      hash: 'a3',
      uploadedAt: 10,
      collections: [{ name: 'A', isFeatured: true }],
    });

    const rails = deriveDiscoveryRails([a1, a2, a3]);

    const allFeatured = rails.featuredGroups.flatMap(([, books]) => books.map((b) => b.hash));
    // 'a1' appears exactly once across all featured groups.
    expect(allFeatured.filter((h) => h === 'a1')).toHaveLength(1);
    expect(allFeatured.filter((h) => h === 'a1')[0]).toBe('a1');
  });

  it('drops a too-small featured collection and releases its books to the grid', () => {
    // A single featured book in collection "Tiny" is below FEATURED_RAIL_MIN_BOOKS,
    // so no rail renders it and it is NOT in renderedHashes (so the grid shows it).
    const tiny = createMockBook({
      hash: 'tiny',
      uploadedAt: undefined, // not "recently added" either
      collections: [{ name: 'Tiny', isFeatured: true }],
    });

    const rails = deriveDiscoveryRails([tiny]);

    expect(rails.featuredGroups).toHaveLength(0);
    expect(rails.renderedHashes.has('tiny')).toBe(false);
  });

  it('still surfaces a too-small featured book in Recently Added when it was uploaded', () => {
    // The book is featured-but-too-small; it gets released from the featured pass,
    // then the Recently Added pass (it has uploadedAt) picks it up. Net: rendered
    // once, in Recently Added.
    const book = createMockBook({
      hash: 'solo',
      uploadedAt: 999,
      collections: [{ name: 'Tiny', isFeatured: true }],
    });

    const rails = deriveDiscoveryRails([book]);

    expect(rails.featuredGroups).toHaveLength(0);
    expect(rails.latestUploaded.map((b) => b.hash)).toEqual(['solo']);
    expect(rails.renderedHashes.has('solo')).toBe(true);
  });

  it('renderedHashes equals the union of all actually rendered rail books', () => {
    const reading = createMockBook({ hash: 'r', progress: [10, 100] });
    const featured = [1, 2, 3].map((n) =>
      createMockBook({ hash: `f${n}`, collections: [{ name: 'Picks', isFeatured: true }] }),
    );
    const recent = createMockBook({ hash: 'u', uploadedAt: 5 });

    const rails = deriveDiscoveryRails([reading, ...featured, recent]);

    const renderedFromRails = new Set<string>([
      ...rails.continueReading.map((b) => b.hash),
      ...rails.featuredGroups.flatMap(([, books]) => books.map((b) => b.hash)),
      ...rails.latestUploaded.map((b) => b.hash),
    ]);
    expect(rails.renderedHashes).toEqual(renderedFromRails);
    expect(rails.renderedHashes.size).toBe(1 + FEATURED_RAIL_MIN_BOOKS + 1);
  });

  it('regression: every catalog book lands in a rail when all are recently uploaded (grid filters to empty)', () => {
    // Reproduces the production case behind the A2 dedup bug: a small catalog where
    // every (non-imported, non-deleted) book has an `uploadedAt`, so all of them
    // render in the "Recently Added" rail. `renderedHashes` must then cover EVERY
    // book — the page feeds this set to the grid as the exclusion list, so the grid
    // (default browse) filters down to empty and no book is duplicated rail+grid.
    const catalog = [
      createMockBook({ hash: 'epub-1', title: '低智商犯罪', uploadedAt: 1780732942981 }),
      createMockBook({ hash: 'pdf-1', title: '2026Q1阳光期刊', uploadedAt: 1780732929195 }),
    ];

    const rails = deriveDiscoveryRails(catalog);

    expect(rails.latestUploaded.map((b) => b.hash).sort()).toEqual(['epub-1', 'pdf-1']);
    // renderedHashes is the exact exclusion set the page hands the grid.
    expect(rails.renderedHashes.size).toBe(2);
    // Simulating the grid's default-browse exclusion leaves nothing behind.
    const gridAfterExclusion = catalog.filter((b) => !rails.renderedHashes.has(b.hash));
    expect(gridAfterExclusion).toHaveLength(0);
  });
});
