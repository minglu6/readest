import { describe, test, expect, beforeEach, vi } from 'vitest';

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
}));

vi.mock('@/utils/md5', () => ({
  md5Fingerprint: (value: string) => `md5_${value.replace(/[^a-zA-Z0-9]/g, '_')}`,
}));

import { useLibraryStore } from '@/store/libraryStore';
import type { Book } from '@/types/book';

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    hash: 'hash1',
    format: 'EPUB',
    title: 'Test Book',
    author: 'Author',
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

describe('libraryStore.resetLibrary', () => {
  beforeEach(() => {
    useLibraryStore.setState({
      library: [],
      libraryLoaded: false,
      isSyncing: false,
      syncProgress: 0,
      currentBookshelf: [],
      selectedBooks: new Set(),
      groups: {},
      hashIndex: new Map(),
      visibleLibrary: [],
    });
  });

  test('clears library and resets libraryLoaded to false', () => {
    const books = [makeBook({ hash: 'a' }), makeBook({ hash: 'b' })];
    useLibraryStore.getState().setLibrary(books);
    expect(useLibraryStore.getState().library).toHaveLength(2);
    expect(useLibraryStore.getState().libraryLoaded).toBe(true);

    useLibraryStore.getState().resetLibrary();

    expect(useLibraryStore.getState().library).toEqual([]);
    expect(useLibraryStore.getState().libraryLoaded).toBe(false);
  });

  test('clears all derived caches (hashIndex, visibleLibrary, groups)', () => {
    const books = [makeBook({ hash: 'a', groupName: 'Fiction' }), makeBook({ hash: 'b' })];
    useLibraryStore.getState().setLibrary(books);
    expect(useLibraryStore.getState().hashIndex.size).toBe(2);
    expect(useLibraryStore.getState().visibleLibrary).toHaveLength(2);
    expect(useLibraryStore.getState().getGroups()).toHaveLength(1);

    useLibraryStore.getState().resetLibrary();

    expect(useLibraryStore.getState().hashIndex.size).toBe(0);
    expect(useLibraryStore.getState().visibleLibrary).toEqual([]);
    expect(useLibraryStore.getState().groups).toEqual({});
    expect(useLibraryStore.getState().currentBookshelf).toEqual([]);
  });

  test('clears in-progress selection and sync state', () => {
    useLibraryStore.getState().setLibrary([makeBook({ hash: 'a' })]);
    useLibraryStore.getState().setSelectedBooks(['a']);
    useLibraryStore.setState({ isSyncing: true, syncProgress: 0.5 });

    useLibraryStore.getState().resetLibrary();

    expect(useLibraryStore.getState().getSelectedBooks()).toEqual([]);
    expect(useLibraryStore.getState().isSyncing).toBe(false);
    expect(useLibraryStore.getState().syncProgress).toBe(0);
  });

  test('is idempotent — calling on already-empty store is a no-op', () => {
    useLibraryStore.getState().resetLibrary();
    useLibraryStore.getState().resetLibrary();

    expect(useLibraryStore.getState().library).toEqual([]);
    expect(useLibraryStore.getState().libraryLoaded).toBe(false);
    expect(useLibraryStore.getState().hashIndex.size).toBe(0);
  });
});
