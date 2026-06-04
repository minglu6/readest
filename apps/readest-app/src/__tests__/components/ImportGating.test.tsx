/**
 * Import gating tests across UI entry points listed in the PRD
 * `05-20-library-sync-button-and-on-demand-download-readonly-mode`.
 *
 * The deployment now ENABLES user import by default (hybrid model — see
 * `helpers/import.ts`), but every import UI entry is still gated on
 * `useImportEnabled()` so a deployment can turn import back off. These tests
 * mock the gate OFF and pin "not rendered" for each entry — the defense-in-depth
 * contract a future contributor adding a new import entry must preserve.
 *
 * Covered:
 *   1. LibraryHeader — "Import Books" dropdown trigger is gone. (Phase ③
 *      moved the sync entry out of the titlebar into the shelf-view
 *      header, so the readonly titlebar now shows neither Import nor
 *      Sync — sync lives only in the shelf view.)
 *   2. ImportMenu — returns null when import is disabled (defense in
 *      depth; parent already hides the mount).
 *   3. LibraryEmptyState — "Import Books" button absent; replaced with
 *      the "Waiting for admin to upload books" message.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.resetModules();
});

const stubTranslationFactory = () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) =>
    options ? key.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? '')) : key,
});

describe('LibraryHeader — Import Books trigger gating', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('does not render the "Import Books" dropdown when import is disabled', async () => {
    vi.doMock('@/hooks/useImportEnabled', () => ({ useImportEnabled: () => false }));
    vi.doMock('@/hooks/useTranslation', stubTranslationFactory);
    vi.doMock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: () => 18 }));
    vi.doMock('@/hooks/useTrafficLight', () => ({
      useTrafficLight: () => ({ isTrafficLightVisible: false }),
    }));
    vi.doMock('@/hooks/useShortcuts', () => ({ default: () => undefined }));
    vi.doMock('@/context/EnvContext', () => ({
      useEnv: () => ({
        appService: { isMobile: false, hasWindowBar: false, hasUpdater: false, hasWindow: false },
      }),
    }));
    vi.doMock('@/store/themeStore', () => ({
      useThemeStore: () => ({
        systemUIVisible: true,
        statusBarHeight: 0,
        safeAreaInsets: { top: 0, bottom: 0, left: 0, right: 0 },
      }),
    }));
    const libraryState = { currentBookshelf: [], isSyncing: false };
    const settingsState = { settings: { lastSyncedAtBooks: 0 } };
    vi.doMock('@/store/libraryStore', () => ({
      useLibraryStore: <T,>(selector?: (s: typeof libraryState) => T) =>
        selector ? selector(libraryState) : libraryState,
    }));
    vi.doMock('@/store/settingsStore', () => ({
      useSettingsStore: <T,>(selector?: (s: typeof settingsState) => T) =>
        selector ? selector(settingsState) : settingsState,
    }));
    vi.doMock('next/navigation', () => ({
      useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
      useSearchParams: () => new URLSearchParams(),
    }));
    vi.doMock('dayjs', () => ({ default: () => ({ fromNow: () => 'just now' }) }));

    const { default: LibraryHeader } = await import('@/app/library/components/LibraryHeader');

    render(
      <LibraryHeader
        isSelectMode={false}
        isSelectAll={false}
        onPullLibrary={vi.fn()}
        onImportBooksFromFiles={vi.fn()}
        onOpenCatalogManager={vi.fn()}
        onToggleSelectMode={vi.fn()}
        onSelectAll={vi.fn()}
        onDeselectAll={vi.fn()}
      />,
    );

    // The "Import Books" dropdown surfaces its label via aria-label on
    // the trigger button — should be absent in readonly mode.
    expect(screen.queryByLabelText('Import Books')).toBeNull();
    // Phase ③: the sync entry moved to the shelf-view header, so the
    // (non-shelf) library titlebar shows NO sync control either —
    // neither the "Never synced" nor a "Synced X ago" label.
    expect(screen.queryByLabelText('Never synced')).toBeNull();
    expect(screen.queryByLabelText(/^Synced /)).toBeNull();
  });
});

describe('ImportMenu — defense-in-depth gating', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('renders null when import is disabled even if mounted directly', async () => {
    vi.doMock('@/hooks/useImportEnabled', () => ({ useImportEnabled: () => false }));
    vi.doMock('@/hooks/useTranslation', stubTranslationFactory);
    vi.doMock('@/context/EnvContext', () => ({
      useEnv: () => ({ appService: { isOnlineCatalogsAccessible: false } }),
    }));

    const { default: ImportMenu } = await import('@/app/library/components/ImportMenu');
    const { container } = render(
      <ImportMenu onImportBooksFromFiles={vi.fn()} onOpenCatalogManager={vi.fn()} />,
    );

    expect(container.firstChild).toBeNull();
    expect(screen.queryByText('From Local File')).toBeNull();
    expect(screen.queryByText('OPDS Catalogs')).toBeNull();
    expect(screen.queryByText('Online Library')).toBeNull();
  });
});

describe('LibraryEmptyState — Import Books button gating', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('hides the "Import Books" button and shows the admin-waiting copy', async () => {
    vi.doMock('@/hooks/useImportEnabled', () => ({ useImportEnabled: () => false }));
    vi.doMock('@/hooks/useTranslation', stubTranslationFactory);
    vi.doMock('@/context/EnvContext', () => ({
      useEnv: () => ({ appService: { isMobile: false } }),
    }));
    vi.doMock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
    vi.doMock('@/hooks/useAppRouter', () => ({ useAppRouter: () => ({ push: vi.fn() }) }));

    const { default: LibraryEmptyState } =
      await import('@/app/library/components/LibraryEmptyState');
    render(<LibraryEmptyState onImport={vi.fn()} />);

    // The "Import Books" button must be gone.
    expect(screen.queryByRole('button', { name: 'Import Books' })).toBeNull();
    // The new copy must be present.
    expect(screen.getByText('Waiting for admin to upload books')).toBeTruthy();
  });
});
