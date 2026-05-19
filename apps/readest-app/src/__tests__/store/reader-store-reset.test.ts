import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('@/store/bookDataStore', async () => {
  const { create } = await import('zustand');
  return {
    useBookDataStore: create(() => ({
      booksData: {} as Record<string, unknown>,
    })),
  };
});

vi.mock('@/store/settingsStore', () => {
  const { create } = require('zustand');
  return {
    useSettingsStore: create(() => ({
      settings: {},
    })),
  };
});

vi.mock('@/store/libraryStore', () => {
  const { create } = require('zustand');
  return {
    useLibraryStore: create(() => ({
      library: [],
      hashIndex: new Map(),
      setLibrary: vi.fn(),
      getBookByHash: vi.fn(),
      updateBookProgress: vi.fn(),
      rebuildHashIndex: vi.fn(),
    })),
  };
});

vi.mock('@/utils/misc', () => ({
  uniqueId: vi.fn(() => 'mock-uid-123'),
}));

vi.mock('@/services/nav', () => ({ updateToc: vi.fn() }));
vi.mock('@/utils/book', () => ({
  formatTitle: vi.fn((t: string) => t),
  getMetadataHash: vi.fn(() => 'hash'),
  getPrimaryLanguage: vi.fn(() => 'en'),
}));
vi.mock('@/utils/path', () => ({
  getBaseFilename: vi.fn((n: string) => n),
}));
vi.mock('@/services/constants', () => ({
  SUPPORTED_LANGNAMES: {},
}));
vi.mock('@/libs/document', () => ({
  DocumentLoader: vi.fn(),
}));
vi.mock('@/services/opds/pseStream', () => ({
  isPseStreamFileName: () => false,
  openPseStreamBook: vi.fn(),
  parsePseStreamFileName: vi.fn(),
}));

import { useReaderStore } from '@/store/readerStore';

describe('readerStore.resetReader', () => {
  beforeEach(() => {
    useReaderStore.setState({
      viewStates: {},
      bookKeys: [],
      hoveredBookKey: null,
    });
  });

  test('clears viewStates, bookKeys, and hoveredBookKey', () => {
    useReaderStore.setState({
      viewStates: {
        'book1-view0': {
          key: 'book1-view0',
          view: null,
          viewerKey: 'k1',
          isPrimary: true,
          loading: false,
          inited: true,
          error: null,
          progress: null,
          ribbonVisible: false,
          ttsEnabled: false,
          syncing: false,
          gridInsets: null,
          previewMode: false,
          viewSettings: null,
        },
      },
      bookKeys: ['book1-view0'],
      hoveredBookKey: 'book1-view0',
    });

    useReaderStore.getState().resetReader();

    expect(useReaderStore.getState().viewStates).toEqual({});
    expect(useReaderStore.getState().bookKeys).toEqual([]);
    expect(useReaderStore.getState().hoveredBookKey).toBeNull();
  });

  test('is idempotent on already-empty store', () => {
    useReaderStore.getState().resetReader();
    useReaderStore.getState().resetReader();
    expect(useReaderStore.getState().viewStates).toEqual({});
    expect(useReaderStore.getState().bookKeys).toEqual([]);
  });
});
