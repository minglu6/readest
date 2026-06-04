import { describe, it, expect } from 'vitest';
import {
  bookMatchesStatus,
  ensureReadingStatusFilter,
  shouldShowDiscovery,
  createBookSorter,
  getBookSortValue,
} from '@/app/library/utils/libraryUtils';
import { Book } from '@/types/book';
import { LibraryGroupByType, LibrarySortByType } from '@/types/settings';
import { BookMetadata } from '@/libs/document';

/**
 * Tests for the reading-status filter (#1) added to libraryUtils:
 * - bookMatchesStatus — three-state inference (unread / reading / finished)
 * - ensureReadingStatusFilter — URL-param narrowing
 * - shouldShowDiscovery — `status` hides the discovery rails
 * - createBookSorter / getBookSortValue — Progress sort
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

describe('bookMatchesStatus — finished', () => {
  it('matches only an explicit finished status', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'finished' }), 'finished')).toBe(true);
  });

  it('does not treat a 100% progress without explicit status as finished', () => {
    // A fully-read book without an explicit `finished` tag is NOT "finished" —
    // finished requires the explicit status (mirrors getContinueReadingBooks).
    const book = createMockBook({ progress: [2, 2] }); // 100%
    expect(bookMatchesStatus(book, 'finished')).toBe(false);
  });

  it('does not match reading / unread books', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'reading' }), 'finished')).toBe(false);
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'unread' }), 'finished')).toBe(false);
  });
});

describe('bookMatchesStatus — unread', () => {
  it('matches an explicit unread status', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'unread' }), 'unread')).toBe(true);
  });

  it('infers unread when there is no status and no progress', () => {
    expect(bookMatchesStatus(createMockBook(), 'unread')).toBe(true);
  });

  it('infers unread when there is no status and 0% progress', () => {
    expect(bookMatchesStatus(createMockBook({ progress: [0, 5] }), 'unread')).toBe(true);
  });

  it('does not infer unread when there is partial progress', () => {
    expect(bookMatchesStatus(createMockBook({ progress: [1, 5] }), 'unread')).toBe(false);
  });

  it('does not match explicit reading / finished books', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'reading' }), 'unread')).toBe(false);
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'finished' }), 'unread')).toBe(false);
  });
});

describe('bookMatchesStatus — reading', () => {
  it('matches an explicit reading status', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'reading' }), 'reading')).toBe(true);
  });

  it('infers reading from partial progress with no explicit status', () => {
    expect(bookMatchesStatus(createMockBook({ progress: [1, 2] }), 'reading')).toBe(true); // 50%
  });

  it('does not infer reading from 0% progress', () => {
    expect(bookMatchesStatus(createMockBook({ progress: [0, 2] }), 'reading')).toBe(false);
  });

  it('does not infer reading from 100% progress', () => {
    expect(bookMatchesStatus(createMockBook({ progress: [2, 2] }), 'reading')).toBe(false);
  });

  it('does not match explicit unread / finished books', () => {
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'unread' }), 'reading')).toBe(false);
    expect(bookMatchesStatus(createMockBook({ readingStatus: 'finished' }), 'reading')).toBe(false);
  });
});

describe('bookMatchesStatus — partition (no explicit status)', () => {
  it('a no-status no-progress book matches exactly one bucket (unread)', () => {
    const book = createMockBook();
    expect(bookMatchesStatus(book, 'unread')).toBe(true);
    expect(bookMatchesStatus(book, 'reading')).toBe(false);
    expect(bookMatchesStatus(book, 'finished')).toBe(false);
  });

  it('a no-status partial-progress book matches exactly one bucket (reading)', () => {
    const book = createMockBook({ progress: [3, 10] }); // 30%
    expect(bookMatchesStatus(book, 'unread')).toBe(false);
    expect(bookMatchesStatus(book, 'reading')).toBe(true);
    expect(bookMatchesStatus(book, 'finished')).toBe(false);
  });
});

describe('ensureReadingStatusFilter', () => {
  it('accepts the three valid filter values', () => {
    expect(ensureReadingStatusFilter('unread')).toBe('unread');
    expect(ensureReadingStatusFilter('reading')).toBe('reading');
    expect(ensureReadingStatusFilter('finished')).toBe('finished');
  });

  it('returns null for absent / empty / unrecognized values', () => {
    expect(ensureReadingStatusFilter(null)).toBeNull();
    expect(ensureReadingStatusFilter(undefined)).toBeNull();
    expect(ensureReadingStatusFilter('')).toBeNull();
    expect(ensureReadingStatusFilter('all')).toBeNull();
    expect(ensureReadingStatusFilter('bogus')).toBeNull();
  });
});

describe('shouldShowDiscovery — status', () => {
  const base = {
    queryTerm: '',
    group: '',
    collection: '',
    tag: '',
    status: '',
    shelf: false,
    groupBy: LibraryGroupByType.Group,
  };

  it('shows discovery when no status filter is active', () => {
    expect(shouldShowDiscovery(base)).toBe(true);
  });

  it('hides discovery when a status filter is active', () => {
    expect(shouldShowDiscovery({ ...base, status: 'reading' })).toBe(false);
    expect(shouldShowDiscovery({ ...base, status: 'unread' })).toBe(false);
    expect(shouldShowDiscovery({ ...base, status: 'finished' })).toBe(false);
  });
});

describe('createBookSorter — Progress', () => {
  it('sorts ascending by reading-progress percentage', () => {
    const sorter = createBookSorter(LibrarySortByType.Progress, 'en');
    const low = createMockBook({ hash: 'low', progress: [1, 10] }); // 10%
    const high = createMockBook({ hash: 'high', progress: [9, 10] }); // 90%
    expect(sorter(low, high)).toBeLessThan(0);
    expect(sorter(high, low)).toBeGreaterThan(0);
  });

  it('treats books without progress as 0%', () => {
    const sorter = createBookSorter(LibrarySortByType.Progress, 'en');
    const none = createMockBook({ hash: 'none' });
    const some = createMockBook({ hash: 'some', progress: [1, 4] }); // 25%
    expect(sorter(none, some)).toBeLessThan(0);
  });
});

describe('getBookSortValue — Progress', () => {
  it('returns the progress percentage', () => {
    expect(getBookSortValue(createMockBook({ progress: [1, 4] }), LibrarySortByType.Progress)).toBe(
      25,
    );
  });

  it('returns 0 when there is no progress', () => {
    expect(getBookSortValue(createMockBook(), LibrarySortByType.Progress)).toBe(0);
  });
});
