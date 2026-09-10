import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

// ── Spies for each store reset action and the auth / env / router APIs ──

const resetLibrarySpy = vi.fn();
const resetBookDataSpy = vi.fn();
const resetReaderSpy = vi.fn();
const resetNotebookSpy = vi.fn();
const resetSidebarSpy = vi.fn();
const resetParallelViewSpy = vi.fn();
const resetTransfersSpy = vi.fn();
const resetCustomDictionarySpy = vi.fn();
const resetCustomFontSpy = vi.fn();
const resetCustomOPDSSpy = vi.fn();
const resetCustomTextureSpy = vi.fn();

const setSettingsSpy = vi.fn();
const saveSettingsSpy = vi.fn();
const settingsState = {
  settings: {
    keepLogin: true,
    customFonts: ['preload'],
    // Session-state fields that the new logout cleanup should reset.
    // Seeded with non-default values so the test can assert they were wiped.
    lastSyncedAtBooks: 1700000000000,
    lastSyncedAtConfigs: 1700000000001,
    lastSyncedAtNotes: 1700000000002,
    lastSyncedAtReplicas: { dictionary: 'cur-dict', font: 'cur-font' },
    lastOpenBooks: ['stale-id-1', 'stale-id-2'],
  } as Record<string, unknown>,
  setSettings: setSettingsSpy,
  saveSettings: saveSettingsSpy,
};

const clearLocalLibraryMetadataSpy = vi.fn(async () => {});
const appServiceShape = { clearLocalLibraryMetadata: clearLocalLibraryMetadataSpy };

let envValue: { envConfig: unknown; appService: unknown } = {
  envConfig: { name: 'env' },
  appService: appServiceShape,
};

const authLogoutSpy = vi.fn(async () => false);

const routerReplaceSpy = vi.fn();

// ── Mocks ────────────────────────────────────────────────────────

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: routerReplaceSpy }),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => envValue,
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ logout: authLogoutSpy }),
}));

vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: {
    getState: () => ({ resetLibrary: resetLibrarySpy }),
  },
}));

vi.mock('@/store/bookDataStore', () => ({
  useBookDataStore: {
    getState: () => ({ resetBookData: resetBookDataSpy }),
  },
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: {
    getState: () => ({ resetReader: resetReaderSpy }),
  },
}));

vi.mock('@/store/notebookStore', () => ({
  useNotebookStore: {
    getState: () => ({ resetNotebook: resetNotebookSpy }),
  },
}));

vi.mock('@/store/sidebarStore', () => ({
  useSidebarStore: {
    getState: () => ({ resetSidebar: resetSidebarSpy }),
  },
}));

vi.mock('@/store/parallelViewStore', () => ({
  useParallelViewStore: {
    getState: () => ({ resetParallelView: resetParallelViewSpy }),
  },
}));

vi.mock('@/store/transferStore', () => ({
  useTransferStore: {
    getState: () => ({ resetTransfers: resetTransfersSpy }),
  },
}));

vi.mock('@/store/customDictionaryStore', () => ({
  useCustomDictionaryStore: {
    getState: () => ({ resetCustomDictionary: resetCustomDictionarySpy }),
  },
}));

vi.mock('@/store/customFontStore', () => ({
  useCustomFontStore: {
    getState: () => ({ resetCustomFont: resetCustomFontSpy }),
  },
}));

vi.mock('@/store/customOPDSStore', () => ({
  useCustomOPDSStore: {
    getState: () => ({ resetCustomOPDS: resetCustomOPDSSpy }),
  },
}));

vi.mock('@/store/customTextureStore', () => ({
  useCustomTextureStore: {
    getState: () => ({ resetCustomTexture: resetCustomTextureSpy }),
  },
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: {
    getState: () => settingsState,
  },
}));

vi.mock('@/helpers/settings', () => ({
  saveSysSettings: vi.fn(async () => {}),
}));

// Import AFTER all mocks are declared so the hook resolves them.
// eslint-disable-next-line import/first
import { useUserActions } from '@/hooks/useUserActions';
// eslint-disable-next-line import/first
import { saveSysSettings as saveSysSettingsMock } from '@/helpers/settings';

beforeEach(() => {
  resetLibrarySpy.mockClear();
  resetBookDataSpy.mockClear();
  resetReaderSpy.mockClear();
  resetNotebookSpy.mockClear();
  resetSidebarSpy.mockClear();
  resetParallelViewSpy.mockClear();
  resetTransfersSpy.mockClear();
  resetCustomDictionarySpy.mockClear();
  resetCustomFontSpy.mockClear();
  resetCustomOPDSSpy.mockClear();
  resetCustomTextureSpy.mockClear();
  setSettingsSpy.mockClear();
  saveSettingsSpy.mockClear();
  clearLocalLibraryMetadataSpy.mockClear();
  authLogoutSpy.mockClear();
  authLogoutSpy.mockResolvedValue(false);
  routerReplaceSpy.mockClear();
  (saveSysSettingsMock as unknown as ReturnType<typeof vi.fn>).mockClear();
  envValue = { envConfig: { name: 'env' }, appService: appServiceShape };
  settingsState.settings = {
    keepLogin: true,
    customFonts: ['preload'],
    lastSyncedAtBooks: 1700000000000,
    lastSyncedAtConfigs: 1700000000001,
    lastSyncedAtNotes: 1700000000002,
    lastSyncedAtReplicas: { dictionary: 'cur-dict', font: 'cur-font' },
    lastOpenBooks: ['stale-id-1', 'stale-id-2'],
  };
});

afterEach(() => {
  cleanup();
});

describe('useUserActions.handleLogout', () => {
  test('calls every user-scoped store reset action', async () => {
    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(resetLibrarySpy).toHaveBeenCalledTimes(1);
    expect(resetBookDataSpy).toHaveBeenCalledTimes(1);
    expect(resetReaderSpy).toHaveBeenCalledTimes(1);
    expect(resetNotebookSpy).toHaveBeenCalledTimes(1);
    expect(resetSidebarSpy).toHaveBeenCalledTimes(1);
    expect(resetParallelViewSpy).toHaveBeenCalledTimes(1);
    expect(resetTransfersSpy).toHaveBeenCalledTimes(1);
    expect(resetCustomDictionarySpy).toHaveBeenCalledTimes(1);
    expect(resetCustomFontSpy).toHaveBeenCalledTimes(1);
    expect(resetCustomOPDSSpy).toHaveBeenCalledTimes(1);
    expect(resetCustomTextureSpy).toHaveBeenCalledTimes(1);
  });

  test('clears custom-asset keys from settings so loaders cannot rehydrate them', async () => {
    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(setSettingsSpy).toHaveBeenCalledTimes(1);
    const newSettings = setSettingsSpy.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(newSettings['customFonts']).toEqual([]);
    expect(newSettings['customTextures']).toEqual([]);
    expect(newSettings['customDictionaries']).toEqual([]);
    expect(newSettings['opdsCatalogs']).toEqual([]);
    expect(newSettings['dictionarySettings']).toEqual({
      providerOrder: [],
      providerEnabled: {},
      webSearches: [],
    });
    // Reading-preference adjacent state is preserved — keepLogin
    // must stay true so the /library page guard keeps redirecting
    // unauthenticated users to /auth (AC-2).
    expect(newSettings['keepLogin']).toBe(true);
  });

  test('clears user-bound session state (lastSyncedAt* + lastOpenBooks) so re-login pulls a fresh library', async () => {
    // Regression for `05-20-fix-library-race-and-stale-lastopenbooks` Bug 1
    // and Bug 2 (a): without this, a logout → login (same account or
    // different) would leave the prior session's sync cursors in place.
    // pullLibrary would ask the server for "changes since cursor" and get
    // an empty delta, so the locally-wiped library.json would never refill
    // and the bookshelf would stay blank. Stale `lastOpenBooks` also
    // triggered "Book not found" toasts when ReaderContent tried to auto-
    // open a book id from the previous account.
    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(setSettingsSpy).toHaveBeenCalledTimes(1);
    const newSettings = setSettingsSpy.mock.calls[0]?.[0] as Record<string, unknown>;

    // All `*lastSyncedAt*` cursors on the root SystemSettings shape are
    // reset. `0` means "no prior sync" — the next pullLibrary uses it as
    // `since` and fetches the full snapshot.
    expect(newSettings['lastSyncedAtBooks']).toBe(0);
    expect(newSettings['lastSyncedAtConfigs']).toBe(0);
    expect(newSettings['lastSyncedAtNotes']).toBe(0);
    // Per-kind HLC cursors for replica sync (dictionary / font / texture /
    // opds_catalog) live as a Record<string, string>. Empty record = pull
    // every kind from the beginning on next sync.
    expect(newSettings['lastSyncedAtReplicas']).toEqual({});

    // Stale `lastOpenBooks` from the previous session is wiped so neither
    // ReaderContent's URL fallback nor library/page's `handleOpenLastBooks`
    // can auto-open a book that no longer belongs to the current library.
    expect(newSettings['lastOpenBooks']).toEqual([]);
  });

  test('awaits appService.clearLocalLibraryMetadata BEFORE redirect commits', async () => {
    let resolveClear: (() => void) | null = null;
    clearLocalLibraryMetadataSpy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveClear = () => resolve();
        }),
    );

    const { result } = renderHook(() => useUserActions());
    let logoutPromise: Promise<unknown> | undefined;
    await act(async () => {
      logoutPromise = result.current.handleLogout();
      // Yield to the microtask queue once. clearLocalLibraryMetadata
      // is pending → redirect has NOT happened yet.
      await Promise.resolve();
      expect(clearLocalLibraryMetadataSpy).toHaveBeenCalledTimes(1);
      expect(routerReplaceSpy).not.toHaveBeenCalled();

      // Resolve the disk clear; logout should proceed and call replace.
      resolveClear?.();
      await logoutPromise;
    });
    expect(routerReplaceSpy).toHaveBeenCalledWith('/auth');
  });

  test('still redirects when clearLocalLibraryMetadata rejects', async () => {
    clearLocalLibraryMetadataSpy.mockRejectedValueOnce(new Error('disk locked'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(routerReplaceSpy).toHaveBeenCalledWith('/auth');
    expect(authLogoutSpy).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  test('calls auth.logout and leaves keepLogin untouched so the /library guard still redirects', async () => {
    // Regression for AC-2: the library page guard at
    // `apps/readest-app/src/app/library/page.tsx` only redirects
    // unauthenticated users to /auth when `settings.keepLogin === true`.
    // Persisting `keepLogin: false` on logout disables that guard, so
    // manually navigating back to /library after logout would show an
    // empty shell instead of bouncing to /auth. handleLogout therefore
    // must NOT touch keepLogin.
    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(authLogoutSpy).toHaveBeenCalledTimes(1);
    expect(saveSysSettingsMock).not.toHaveBeenCalled();
  });

  test('proceeds even when appService is null (web bootstrap path)', async () => {
    envValue = { envConfig: { name: 'env' }, appService: null };
    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(clearLocalLibraryMetadataSpy).not.toHaveBeenCalled();
    expect(resetLibrarySpy).toHaveBeenCalledTimes(1);
    expect(routerReplaceSpy).toHaveBeenCalledWith('/auth');
    expect(authLogoutSpy).toHaveBeenCalledTimes(1);
  });

  test('execution order: stores reset → settings clear → disk clear → auth.logout → router.replace', async () => {
    const callOrder: string[] = [];
    resetLibrarySpy.mockImplementationOnce(() => {
      callOrder.push('resetLibrary');
    });
    setSettingsSpy.mockImplementationOnce(() => {
      callOrder.push('setSettings');
    });
    clearLocalLibraryMetadataSpy.mockImplementationOnce(async () => {
      callOrder.push('clearLocalLibraryMetadata');
    });
    authLogoutSpy.mockImplementationOnce(async () => {
      callOrder.push('authLogout');
    });
    routerReplaceSpy.mockImplementationOnce(() => {
      callOrder.push('routerReplace');
    });

    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(callOrder).toEqual([
      'resetLibrary',
      'setSettings',
      'clearLocalLibraryMetadata',
      'authLogout',
      'routerReplace',
    ]);
  });

  test('auth.logout throw does not block router.replace', async () => {
    authLogoutSpy.mockRejectedValueOnce(new Error('upstream sso 500'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(routerReplaceSpy).toHaveBeenCalledWith('/auth');
    warnSpy.mockRestore();
  });

  test('skips router.replace when auth.logout already started IdP redirect', async () => {
    authLogoutSpy.mockResolvedValueOnce(true);

    const { result } = renderHook(() => useUserActions());
    await act(async () => {
      await result.current.handleLogout();
    });

    expect(authLogoutSpy).toHaveBeenCalledTimes(1);
    expect(routerReplaceSpy).not.toHaveBeenCalled();
  });
});
