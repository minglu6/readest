import { useRouter } from 'next/navigation';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useReaderStore } from '@/store/readerStore';
import { useNotebookStore } from '@/store/notebookStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useParallelViewStore } from '@/store/parallelViewStore';
import { useTransferStore } from '@/store/transferStore';
import { useCustomDictionaryStore } from '@/store/customDictionaryStore';
import { useCustomFontStore } from '@/store/customFontStore';
import { useCustomOPDSStore } from '@/store/customOPDSStore';
import { useCustomTextureStore } from '@/store/customTextureStore';
import { useSettingsStore } from '@/store/settingsStore';

export const useUserActions = () => {
  const router = useRouter();
  const { appService } = useEnv();
  const { logout } = useAuth();

  /**
   * Logout — local cleanup → router redirect → best-effort SSO logout.
   *
   * Execution order is load-bearing; see the PR2 + PR3 wiring of the
   * `05-19-logout-clear-library-cache-and-return-to-login` task:
   *
   *   1. Synchronous in-memory reset of every user-scoped zustand store
   *      so the previous user's books / open-book sessions / custom
   *      assets cannot flash in the UI before the redirect commits.
   *
   *   2. Clear the custom-asset fields from `settingsStore.settings`
   *      so the next `loadCustomFonts` / `loadCustomDictionaries` /
   *      `loadCustomTextures` / `loadCustomOPDSCatalogs` calls do not
   *      immediately rehydrate the cleared store state from settings.
   *      (The reset actions only own the zustand slice; the loaders
   *      read from `useSettingsStore.getState().settings`.)
   *
   *   3. Drop `library.json` + `library.json.bak` from disk via the
   *      app-service abstraction. Awaited but wrapped in try/catch so
   *      a stuck file lock does not block the auth-state redirect.
   *
   *   4. Clear React auth state via `AuthContext.logout()`. Note that
   *      this fires the iSungrow `/uaa/logout` request best-effort
   *      under the hood via `SungrowSSOProvider.logout({ active: true })`
   *      — that request is intentionally NOT awaited so its failure
   *      cannot block the UI redirect on the next line.
   *
   *   5. `router.replace('/auth')` so the user sees the login screen
   *      immediately. Using `replace` (not `push`) keeps logout out of
   *      the back-stack.
   *
   * NOTE: We deliberately do NOT flip `settings.keepLogin` to false on
   * logout. In this codebase `keepLogin` is "redirect unauthenticated
   * users to /auth" — the /library page guard at
   * `apps/readest-app/src/app/library/page.tsx` only triggers the
   * redirect when `keepLogin === true && !user`. Persisting `false`
   * would *disable* the guard, so manually navigating back to /library
   * after logout would show an empty shell instead of bouncing to
   * /auth (AC-2 in the logout-cleanup task).
   *
   * `appService` may be null on routes that mount this hook before
   * EnvProvider's async getAppService() resolves; we treat that as
   * "no disk to clean" and proceed.
   */
  const handleLogout = async () => {
    // 1. In-memory reset of user-scoped stores. Each action is idempotent
    //    and never throws — see PR1 tests.
    try {
      useLibraryStore.getState().resetLibrary();
      useBookDataStore.getState().resetBookData();
      useReaderStore.getState().resetReader();
      useNotebookStore.getState().resetNotebook();
      useSidebarStore.getState().resetSidebar();
      useParallelViewStore.getState().resetParallelView();
      useTransferStore.getState().resetTransfers();
      useCustomDictionaryStore.getState().resetCustomDictionary();
      useCustomFontStore.getState().resetCustomFont();
      useCustomOPDSStore.getState().resetCustomOPDS();
      useCustomTextureStore.getState().resetCustomTexture();
    } catch (err) {
      // Defensive: the reset actions are designed to be safe, but one
      // unexpected throw must not derail the rest of the logout chain.
      console.warn('[logout] store reset partially failed', err);
    }

    // 2. Clear the custom-asset settings keys so the loaders don't
    //    immediately rehydrate the previous user's data on next access.
    //    Reading preferences (font face, theme, layout) stay untouched
    //    per the PRD ("保留阅读偏好") — only the user-content fields are
    //    wiped here.
    //
    //    The follow-up task `05-20-fix-library-race-and-stale-lastopenbooks`
    //    also wipes two classes of *session state* that read like
    //    preferences but are actually user-bound:
    //
    //      • `lastSyncedAt*` — sync cursors used as `since=` when pulling
    //        from the server. If they survive logout, the next login (even
    //        as the same user) asks for "changes since the old cursor",
    //        the server returns an empty delta, and `updateLibrary` early-
    //        returns without ever filling the now-empty `library.json`.
    //        The user sees a blank bookshelf. Reset to `0` = "no prior
    //        sync" = full snapshot on next pull. `lastSyncedAtReplicas`
    //        carries per-kind HLC cursors (dictionary / font / texture /
    //        opds_catalog) — reset to `{}` for the same reason.
    //
    //      • `lastOpenBooks` — last opened book ids. After logout +
    //        re-login, these ids may not exist in the (refreshed)
    //        library, which triggered "Unable to open book" toasts in
    //        ReaderContent. Reset to `[]`.
    try {
      const { settings, setSettings } = useSettingsStore.getState();
      setSettings({
        ...settings,
        customFonts: [],
        customTextures: [],
        customDictionaries: [],
        opdsCatalogs: [],
        // dictionarySettings holds providerOrder + per-provider enabled
        // flags + the user's web-search list. The provider IDs of
        // imported dicts are user-content; clearing back to an empty
        // object lets the next user's `loadCustomDictionaries` rebuild
        // the defaults via DEFAULT_DICTIONARY_SETTINGS rather than
        // inheriting the prior user's order.
        dictionarySettings: {
          providerOrder: [],
          providerEnabled: {},
          webSearches: [],
        },
        // Sync cursors — reset to "no prior sync".
        lastSyncedAtBooks: 0,
        lastSyncedAtConfigs: 0,
        lastSyncedAtNotes: 0,
        lastSyncedAtReplicas: {},
        // Session state — last opened book ids belong to the prior user.
        lastOpenBooks: [],
      });
    } catch (err) {
      console.warn('[logout] settings clear partially failed', err);
    }

    // 3. Drop local library metadata. Awaited so the next /auth render
    //    can't race the file deletion, but errors are non-fatal.
    if (appService) {
      try {
        await appService.clearLocalLibraryMetadata();
      } catch (err) {
        console.warn('[logout] clearLocalLibraryMetadata failed', err);
      }
    }

    // 4. Clear React auth state + best-effort SSO server logout. The
    //    SSO request inside AuthContext.logout is fire-and-forget
    //    after PR3, so this only awaits the React state update.
    try {
      await logout();
    } catch (err) {
      console.warn('[logout] auth state clear failed', err);
    }

    // 5. Redirect to /auth synchronously. `replace` keeps logout out
    //    of the back-stack so the back button doesn't bounce back into
    //    a half-cleared /library.
    router.replace('/auth');
  };

  return {
    handleLogout,
  };
};
