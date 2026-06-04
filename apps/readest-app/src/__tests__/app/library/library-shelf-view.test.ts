import { describe, it, expect } from 'vitest';
import {
  bookOnShelf,
  filterBooksOnShelf,
  shouldShowDiscovery,
} from '@/app/library/utils/libraryUtils';
import { Book } from '@/types/book';
import { LibraryGroupByType } from '@/types/settings';
import { BookMetadata } from '@/libs/document';

/**
 * Tests for the shelf/library two-view split (phase ②):
 * - bookOnShelf — a book is "on the shelf" iff it has an `addedToShelfAt` stamp
 *   (the user actively added it in phase ①).
 * - filterBooksOnShelf — narrows a library down to shelf books (drops deleted).
 * - shouldShowDiscovery — the shelf view (`shelf` flag) hides the discovery rails.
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

describe('bookOnShelf', () => {
  it('is true when the book has an addedToShelfAt timestamp', () => {
    expect(bookOnShelf(createMockBook({ addedToShelfAt: Date.now() }))).toBe(true);
  });

  it('is true even for a zero-ish but defined timestamp (epoch)', () => {
    // `addedToShelfAt` is "present => on shelf"; we key off presence, not truthiness,
    // so an early-epoch stamp still counts as on-shelf.
    expect(bookOnShelf(createMockBook({ addedToShelfAt: 0 }))).toBe(true);
  });

  it('is false when addedToShelfAt is absent', () => {
    expect(bookOnShelf(createMockBook())).toBe(false);
  });

  it('is false when addedToShelfAt is explicitly undefined', () => {
    expect(bookOnShelf(createMockBook({ addedToShelfAt: undefined }))).toBe(false);
  });
});

describe('filterBooksOnShelf', () => {
  it('keeps only books that have been added to the shelf', () => {
    const onShelf = createMockBook({ hash: 'on', addedToShelfAt: Date.now() });
    const offShelf = createMockBook({ hash: 'off' });
    const result = filterBooksOnShelf([onShelf, offShelf]);
    expect(result.map((b) => b.hash)).toEqual(['on']);
  });

  it('drops deleted books even if they were on the shelf', () => {
    const deleted = createMockBook({
      hash: 'deleted',
      addedToShelfAt: Date.now(),
      deletedAt: Date.now(),
    });
    const kept = createMockBook({ hash: 'kept', addedToShelfAt: Date.now() });
    const result = filterBooksOnShelf([deleted, kept]);
    expect(result.map((b) => b.hash)).toEqual(['kept']);
  });

  it('returns an empty list when nothing is on the shelf', () => {
    expect(filterBooksOnShelf([createMockBook(), createMockBook()])).toEqual([]);
  });
});

describe('shouldShowDiscovery — shelf view', () => {
  const base = {
    queryTerm: '',
    group: '',
    collection: '',
    tag: '',
    status: '',
    shelf: false,
    groupBy: LibraryGroupByType.Group,
  };

  it('shows discovery in the default library view (shelf flag off)', () => {
    expect(shouldShowDiscovery(base)).toBe(true);
  });

  it('hides discovery when the shelf view is active', () => {
    expect(shouldShowDiscovery({ ...base, shelf: true })).toBe(false);
  });

  it('keeps the shelf flag independent of the other filters', () => {
    // shelf=true must hide discovery on its own, even with everything else clear.
    expect(shouldShowDiscovery({ ...base, shelf: true, groupBy: LibraryGroupByType.None })).toBe(
      false,
    );
  });
});
