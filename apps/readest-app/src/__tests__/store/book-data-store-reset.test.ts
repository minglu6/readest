import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
}));

vi.mock('@/utils/md5', () => ({
  md5Fingerprint: (value: string) => `md5_${value}`,
}));

import { useBookDataStore, type BookData } from '@/store/bookDataStore';

function makeBookData(id: string): BookData {
  return {
    id,
    book: null,
    file: null,
    config: { updatedAt: 1000 },
    bookDoc: null,
    isFixedLayout: false,
  };
}

describe('bookDataStore.resetBookData', () => {
  beforeEach(() => {
    useBookDataStore.setState({ booksData: {} });
  });

  test('clears all book data entries', () => {
    useBookDataStore.setState({
      booksData: {
        book1: makeBookData('book1'),
        book2: makeBookData('book2'),
      },
    });
    expect(Object.keys(useBookDataStore.getState().booksData)).toHaveLength(2);

    useBookDataStore.getState().resetBookData();

    expect(useBookDataStore.getState().booksData).toEqual({});
  });

  test('is idempotent on already-empty store', () => {
    useBookDataStore.getState().resetBookData();
    useBookDataStore.getState().resetBookData();
    expect(useBookDataStore.getState().booksData).toEqual({});
  });
});
