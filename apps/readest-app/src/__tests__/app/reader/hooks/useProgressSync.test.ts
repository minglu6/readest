/**
 * Regression tests for `useProgressSync` — specifically the
 * XPointer-to-CFI conversion fail-open behaviour added on 2026-05-20.
 *
 * KOReader's cre-engine writes XPointer paths that assume an extra
 * <div> wrapper not present in the foliate-js DOM, so the conversion
 * inside `applyRemoteProgress` can throw "Element index N out of
 * bounds for tag div". The fix catches that error so the syncedConfig
 * native CFI still drives view.goTo + hint, and downgrades the log to
 * console.warn (not console.error) so Next.js dev overlay doesn't
 * count it as an issue.
 *
 * AC-5 from `.trellis/tasks/05-20-fix-xpointer-to-cfi-conversion-on-remote-progress-sync/prd.md`.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

type StoreConfig = {
  bookHash: string;
  metaHash: string;
  location: string;
  xpointer?: string;
  updatedAt: number;
};

// vi.mock factories are hoisted above all imports, so they cannot
// close over outer `const`s — every cross-mock spy / piece of state
// lives on a single mutable namespace object that vi.hoisted gives
// us a stable reference to.
const h = vi.hoisted(() => {
  const viewGoToSpy = vi.fn();
  const setHoveredBookKeySpy = vi.fn();
  const setConfigSpy = vi.fn();
  const eventDispatchSpy = vi.fn();
  const getCFIFromXPointerSpy = vi.fn();
  const cfiCompareSpy = vi.fn();

  type BookData = { book: { bookHash: string; metaHash: string; format: string }; bookDoc: object };

  const baseLocalConfig = {
    bookHash: 'h1',
    metaHash: 'm1',
    location: 'epubcfi(/6/2!/4/2)',
    updatedAt: 100,
  };
  const baseBook = { bookHash: 'h1', metaHash: 'm1', format: 'EPUB' };

  const state: {
    config: typeof baseLocalConfig | null;
    bookData: BookData | null;
    view: {
      renderer: {
        getContents: () => Array<{ index: number; doc: Document | null }>;
        primaryIndex: number;
      };
      goTo: typeof viewGoToSpy;
    } | null;
    viewState: { previewMode: boolean } | null;
    syncedConfigs: Array<Record<string, unknown>> | null;
    progress: { location: string } | null;
  } = {
    config: { ...baseLocalConfig },
    bookData: { book: baseBook, bookDoc: { fake: true } },
    view: {
      renderer: {
        getContents: () => [{ index: 0, doc: null }],
        primaryIndex: 0,
      },
      goTo: viewGoToSpy,
    },
    viewState: { previewMode: false },
    syncedConfigs: null,
    progress: { location: 'epubcfi(/6/2!/4/2)' },
  };

  return {
    viewGoToSpy,
    setHoveredBookKeySpy,
    setConfigSpy,
    eventDispatchSpy,
    getCFIFromXPointerSpy,
    cfiCompareSpy,
    state,
    baseLocalConfig,
    baseBook,
  };
});

// ── Mocks ─────────────────────────────────────────────────────────

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' } }),
}));

vi.mock('@/hooks/useSync', () => ({
  useSync: () => ({
    syncedConfigs: h.state.syncedConfigs,
    syncConfigs: vi.fn(async () => {}),
  }),
}));

vi.mock('@/store/bookDataStore', () => {
  const store = {
    getConfig: (_key: string) => h.state.config,
    setConfig: h.setConfigSpy,
    getBookData: (_key: string) => h.state.bookData,
  };
  return {
    useBookDataStore: Object.assign(() => store, { getState: () => store }),
  };
});

vi.mock('@/store/readerStore', () => {
  const store = {
    getView: (_key: string) => h.state.view,
    getProgress: (_key: string) => h.state.progress,
    setHoveredBookKey: h.setHoveredBookKeySpy,
    getViewState: (_key: string) => h.state.viewState,
  };
  return {
    useReaderStore: Object.assign(() => store, { getState: () => store }),
  };
});

vi.mock('@/store/settingsStore', () => {
  const store = { settings: { globalViewSettings: {} } };
  return {
    useSettingsStore: Object.assign(() => store, { getState: () => store }),
  };
});

vi.mock('@/utils/event', () => ({
  eventDispatcher: { dispatch: h.eventDispatchSpy, on: vi.fn(), off: vi.fn() },
}));

vi.mock('@/utils/xcfi', () => ({
  getCFIFromXPointer: h.getCFIFromXPointerSpy,
  getXPointerFromCFI: vi.fn(async () => ({ xpointer: '' })),
}));

vi.mock('@/libs/document', () => ({
  CFI: { compare: h.cfiCompareSpy },
}));

vi.mock('@/utils/serializer', () => ({
  serializeConfig: () => '{}',
}));

vi.mock('@/services/constants', () => ({
  DEFAULT_BOOK_SEARCH_CONFIG: {},
  SYNC_PROGRESS_INTERVAL_SEC: 0,
}));

// Import AFTER mocks so the hook resolves them.
// eslint-disable-next-line import/first
import { useProgressSync } from '@/app/reader/hooks/useProgressSync';

// ── Helpers ───────────────────────────────────────────────────────

const resetMocks = () => {
  h.viewGoToSpy.mockReset();
  h.setHoveredBookKeySpy.mockReset();
  h.setConfigSpy.mockReset();
  h.eventDispatchSpy.mockReset();
  h.getCFIFromXPointerSpy.mockReset();
  h.cfiCompareSpy.mockReset();
  h.state.config = { ...h.baseLocalConfig };
  h.state.bookData = { book: h.baseBook, bookDoc: { fake: true } };
  h.state.view = {
    renderer: {
      getContents: () => [{ index: 0, doc: null }],
      primaryIndex: 0,
    },
    goTo: h.viewGoToSpy,
  };
  h.state.viewState = { previewMode: false };
  h.state.syncedConfigs = null;
  h.state.progress = { location: 'epubcfi(/6/2!/4/2)' };
};

// ── Tests ─────────────────────────────────────────────────────────

describe('useProgressSync applyRemoteProgress XPointer fail-open', () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    resetMocks();
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    cleanup();
  });

  test('XPointer rejection falls back to syncedConfig.location and logs warn (not error)', async () => {
    // AC-1 + AC-5 first assertion.
    // KOReader sent both an xpointer and a native CFI. The xpointer cannot
    // be resolved on the foliate-js DOM but the native CFI is still valid,
    // so view.goTo must drive to syncedConfig.location and the failure
    // must surface as console.warn — NEVER console.error (Next.js dev
    // overlay counts only errors as issues).
    const remoteCFI = 'epubcfi(/6/2!/4/8)'; // strictly later than local
    const xpointerError = new Error(
      'Failed to convert XPointer /body/DocFragment[1]/body/div[1]/...: ' +
        'Element index 0 out of bounds for tag div',
    );
    h.getCFIFromXPointerSpy.mockRejectedValueOnce(xpointerError);
    // String CFIs we use here happen to lexicographically sort the right
    // way (local < remote < candidate), but we stub CFI.compare anyway
    // to keep the assertion independent of foliate-js' real semantics.
    h.cfiCompareSpy.mockImplementation((a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1));

    h.state.syncedConfigs = [
      {
        bookHash: 'h1',
        metaHash: 'm1',
        location: remoteCFI,
        xpointer: '/body/DocFragment[1]/body/div[1]/p[3]/text().0',
        updatedAt: 200,
      } as StoreConfig,
    ];

    await act(async () => {
      renderHook(() => useProgressSync('book-1'));
      // Let the pull effect run + microtasks settle (applyRemoteProgress is async).
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(h.getCFIFromXPointerSpy).toHaveBeenCalledTimes(1);
    });

    // Fail-open: view.goTo still fires with the syncedConfig.location CFI.
    await waitFor(() => {
      expect(h.viewGoToSpy).toHaveBeenCalledTimes(1);
    });
    expect(h.viewGoToSpy).toHaveBeenCalledWith(remoteCFI);
    expect(h.eventDispatchSpy).toHaveBeenCalledWith(
      'hint',
      expect.objectContaining({ bookKey: 'book-1' }),
    );

    // Warn logged, error NOT logged.
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warnArgs = warnSpy.mock.calls[0] ?? [];
    expect(String(warnArgs[0])).toContain('XPointer conversion failed');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('XPointer success → candidate CFI wins over syncedConfig.location when later', async () => {
    // AC-3 + AC-5 second assertion: happy path must still pick the
    // candidateCFI when it's strictly later than syncedConfig.location.
    const remoteSyncedCFI = 'epubcfi(/A)'; // later than local
    const candidateCFI = 'epubcfi(/Z)'; // strictly later than remoteSyncedCFI under lex order
    h.getCFIFromXPointerSpy.mockResolvedValueOnce(candidateCFI);
    h.cfiCompareSpy.mockImplementation((a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1));

    h.state.syncedConfigs = [
      {
        bookHash: 'h1',
        metaHash: 'm1',
        location: remoteSyncedCFI,
        xpointer: '/body/DocFragment[1]/body/p[1]/text().0',
        updatedAt: 200,
      } as StoreConfig,
    ];

    await act(async () => {
      renderHook(() => useProgressSync('book-2'));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(h.getCFIFromXPointerSpy).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(h.viewGoToSpy).toHaveBeenCalledTimes(1);
    });
    expect(h.viewGoToSpy).toHaveBeenCalledWith(candidateCFI);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
