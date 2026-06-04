/**
 * Regression tests for `ReaderContent`'s library guard.
 *
 * Task `05-20-fix-library-race-and-stale-lastopenbooks`, Bug 2 (b):
 * the URL fallback in `/reader/<id>` parses the id without going
 * through library/page's `handleOpenLastBooks` filter. Stale ids
 * (from `lastOpenBooks` residue across logout, bookmarks, shared
 * links pointing at a book the current account does not own, or
 * typos) used to reach `initViewState` and surface as a noisy
 * "Unable to open book" toast in error-loading state.
 *
 * The new gate validates every id against `useLibraryStore.hashIndex`
 * (O(1) per id) *before* touching reader state. If any id is missing
 * we silently `router.replace('/library')` — the AC-4 decision in the
 * PRD ("silent redirect, standard web behaviour").
 *
 * `libraryLoaded === false` at mount is normal (library hydrates
 * asynchronously). The gate subscribes to the store and re-runs once
 * `libraryLoaded` flips to `true`. Tests A/B/C cover the three
 * branches: loaded+missing, loaded+present, and the deferred path.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

// ── Hoisted mutable state shared with the vi.mock factories ────────

const h = vi.hoisted(() => {
  const routerReplaceSpy = vi.fn();
  // Typed explicitly so call-site index access (`calls[0]?.[1]`) is
  // narrowed correctly — the inferred argument tuple from
  // `vi.fn(async () => {})` is `[]`, which tsgo flags.
  const initViewStateSpy = vi.fn(
    async (_envConfig: unknown, _id: string, _key: string, _isPrimary?: boolean) => {},
  );
  const setBookKeysSpy = vi.fn();
  const setSideBarBookKeySpy = vi.fn();
  const getViewStateSpy = vi.fn(() => null);
  const eventDispatchSpy = vi.fn();

  type LibraryState = {
    libraryLoaded: boolean;
    hashIndex: Map<string, number>;
  };

  const libraryState: LibraryState = {
    libraryLoaded: false,
    hashIndex: new Map<string, number>(),
  };

  type Listener = (state: LibraryState, prev: LibraryState) => void;
  const listeners = new Set<Listener>();

  const setLibrary = (next: Partial<LibraryState>): void => {
    const prev = { ...libraryState };
    Object.assign(libraryState, next);
    const snapshot = { ...libraryState };
    for (const listener of listeners) listener(snapshot, prev);
  };

  const subscribe = (cb: Listener): (() => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  };

  const reset = (): void => {
    libraryState.libraryLoaded = false;
    libraryState.hashIndex = new Map();
    listeners.clear();
    routerReplaceSpy.mockClear();
    initViewStateSpy.mockClear();
    setBookKeysSpy.mockClear();
    setSideBarBookKeySpy.mockClear();
    getViewStateSpy.mockClear();
    eventDispatchSpy.mockClear();
  };

  return {
    routerReplaceSpy,
    initViewStateSpy,
    setBookKeysSpy,
    setSideBarBookKeySpy,
    getViewStateSpy,
    eventDispatchSpy,
    libraryState,
    setLibrary,
    subscribe,
    reset,
  };
});

// ── Mocks (hoisted to module top before ReaderContent imports) ─────

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: h.routerReplaceSpy }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { name: 'env' }, appService: null }),
}));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string) => key,
}));

vi.mock('@/hooks/useGamepad', () => ({ useGamepad: vi.fn() }));

vi.mock('../../../../../app/reader/hooks/useBooksManager', () => ({
  default: () => ({
    bookKeys: [],
    dismissBook: vi.fn(),
    getNextBookKey: vi.fn(),
  }),
}));

vi.mock('@/app/reader/hooks/useBooksManager', () => ({
  default: () => ({
    bookKeys: [],
    dismissBook: vi.fn(),
    getNextBookKey: vi.fn(),
  }),
}));

vi.mock('@/app/reader/hooks/useBookShortcuts', () => ({
  default: vi.fn(),
}));

vi.mock('@/store/libraryStore', () => ({
  // Callable as a hook (ReaderContent now reads `setBookOnShelf` via
  // `useLibraryStore()`) while keeping the static getState/subscribe the
  // library URL guard relies on.
  useLibraryStore: Object.assign(() => ({ setBookOnShelf: vi.fn() }), {
    getState: () => h.libraryState,
    subscribe: h.subscribe,
  }),
}));

vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: () => ({
    sideBarBookKey: null,
    setSideBarBookKey: h.setSideBarBookKeySpy,
  }),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: Object.assign(
    () => ({
      saveSettings: vi.fn(),
      isSettingsDialogOpen: false,
      settingsDialogBookKey: null,
    }),
    {
      getState: () => ({
        settings: { lastOpenBooks: [] },
        saveSettings: vi.fn(),
      }),
    },
  ),
}));

vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: () => ({
    getConfig: vi.fn(),
    getBookData: vi.fn(() => null),
    saveConfig: vi.fn(),
  }),
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getView: vi.fn(),
    setBookKeys: h.setBookKeysSpy,
    getViewSettings: vi.fn(() => null),
    initViewState: h.initViewStateSpy,
    getViewState: h.getViewStateSpy,
    clearViewState: vi.fn(),
  }),
}));

vi.mock('@/utils/event', () => ({
  eventDispatcher: {
    dispatch: h.eventDispatchSpy,
    on: vi.fn(),
    off: vi.fn(),
    onSync: vi.fn(),
    offSync: vi.fn(),
  },
}));

vi.mock('@/utils/nav', () => ({
  closeReaderWindowOrGoToLibrary: vi.fn(),
  ensureMainLibraryWindow: vi.fn(),
  navigateToLibrary: vi.fn(),
}));

vi.mock('@/utils/window', () => ({
  tauriHandleClose: vi.fn(),
  tauriHandleOnCloseWindow: vi.fn(),
}));

vi.mock('@/utils/discord', () => ({
  clearDiscordPresence: vi.fn(),
}));

vi.mock('@/services/environment', () => ({
  isTauriAppPlatform: () => false,
}));

vi.mock('@/helpers/openWith', () => ({
  parseOpenWithFiles: vi.fn(async () => []),
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ label: 'main', close: vi.fn() }),
}));

vi.mock('@/components/Spinner', () => ({
  default: () => null,
}));

vi.mock('@/app/reader/components/sidebar/SideBar', () => ({
  default: () => null,
}));

vi.mock('@/app/reader/components/notebook/Notebook', () => ({
  default: () => null,
}));

vi.mock('@/app/reader/components/BooksGrid', () => ({
  default: () => null,
}));

vi.mock('@/components/settings/SettingsDialog', () => ({
  default: () => null,
}));

vi.mock('@/components/metadata', () => ({
  BookDetailModal: () => null,
}));

// Stable id so we can predict the book key.
vi.mock('@/utils/misc', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    uniqueId: () => 'fixed',
  };
});

// eslint-disable-next-line import/first
import ReaderContent from '@/app/reader/components/ReaderContent';
// eslint-disable-next-line import/first
import type { SystemSettings } from '@/types/settings';

const settingsStub = {} as SystemSettings;

beforeEach(() => {
  h.reset();
  // Default pathname — tests override via window.history.replaceState.
  window.history.replaceState({}, '', '/reader/testhash1');
});

afterEach(() => {
  cleanup();
});

describe('ReaderContent — library URL guard', () => {
  test('A: libraryLoaded=true and hashIndex missing the URL id → silent redirect to /library, no initViewState, no toast', () => {
    h.libraryState.libraryLoaded = true;
    h.libraryState.hashIndex = new Map([['someotherhash', 0]]);
    window.history.replaceState({}, '', '/reader/stalehash');

    render(<ReaderContent settings={settingsStub} />);

    expect(h.routerReplaceSpy).toHaveBeenCalledTimes(1);
    expect(h.routerReplaceSpy).toHaveBeenCalledWith('/library');
    expect(h.initViewStateSpy).not.toHaveBeenCalled();
    expect(h.setBookKeysSpy).not.toHaveBeenCalled();
    // No toast dispatch — AC-4 silent.
    const toastDispatches = h.eventDispatchSpy.mock.calls.filter((c) => c[0] === 'toast');
    expect(toastDispatches).toHaveLength(0);
  });

  test('B: libraryLoaded=true and hashIndex contains the URL id → initViewState called, no redirect', () => {
    h.libraryState.libraryLoaded = true;
    h.libraryState.hashIndex = new Map([['validhash', 0]]);
    window.history.replaceState({}, '', '/reader/validhash');

    render(<ReaderContent settings={settingsStub} />);

    expect(h.routerReplaceSpy).not.toHaveBeenCalled();
    expect(h.initViewStateSpy).toHaveBeenCalledTimes(1);
    // First positional arg is envConfig, then id, then key, then isPrimary.
    const call = h.initViewStateSpy.mock.calls[0];
    expect(call?.[1]).toBe('validhash');
    expect(call?.[2]).toBe('validhash-fixed');
    expect(call?.[3]).toBe(true);
    expect(h.setBookKeysSpy).toHaveBeenCalledWith(['validhash-fixed']);
  });

  test('C: libraryLoaded flips false→true after mount → validation runs once with current hashIndex', () => {
    h.libraryState.libraryLoaded = false;
    h.libraryState.hashIndex = new Map();
    window.history.replaceState({}, '', '/reader/willbevalid');

    render(<ReaderContent settings={settingsStub} />);

    // Nothing happened yet — library is still hydrating.
    expect(h.routerReplaceSpy).not.toHaveBeenCalled();
    expect(h.initViewStateSpy).not.toHaveBeenCalled();

    act(() => {
      h.setLibrary({
        libraryLoaded: true,
        hashIndex: new Map([['willbevalid', 0]]),
      });
    });

    // Now the gate ran — id was valid, init proceeds.
    expect(h.routerReplaceSpy).not.toHaveBeenCalled();
    expect(h.initViewStateSpy).toHaveBeenCalledTimes(1);
    expect(h.initViewStateSpy.mock.calls[0]?.[1]).toBe('willbevalid');
  });

  test('C2: libraryLoaded flips false→true with missing id → silent redirect', () => {
    h.libraryState.libraryLoaded = false;
    h.libraryState.hashIndex = new Map();
    window.history.replaceState({}, '', '/reader/neverexisted');

    render(<ReaderContent settings={settingsStub} />);
    expect(h.routerReplaceSpy).not.toHaveBeenCalled();

    act(() => {
      h.setLibrary({
        libraryLoaded: true,
        hashIndex: new Map([['somethingelse', 0]]),
      });
    });

    expect(h.routerReplaceSpy).toHaveBeenCalledWith('/library');
    expect(h.initViewStateSpy).not.toHaveBeenCalled();
  });
});
