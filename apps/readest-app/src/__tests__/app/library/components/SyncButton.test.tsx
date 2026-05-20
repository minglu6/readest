/**
 * Tests for the readonly-mode toolbar `SyncButton` that takes the
 * "Import Books" trigger slot when import is disabled.
 *
 * Covers tooltip ("Never synced" vs "Synced X ago"), click delegation,
 * disabled + spin state when syncing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.resetModules();
});

interface RenderOpts {
  isSyncing?: boolean;
  lastSyncedAtBooks?: number;
}

type PullFn = (fullRefresh?: boolean, verbose?: boolean) => void;

const renderSyncButton = async (onPullLibrary: PullFn, opts: RenderOpts = {}) => {
  vi.resetModules();
  vi.doMock('@/hooks/useTranslation', () => ({
    useTranslation: () => (key: string, options?: Record<string, string | number>) =>
      options ? key.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? '')) : key,
  }));
  const libraryState = { isSyncing: opts.isSyncing ?? false };
  const settingsState = {
    settings: { lastSyncedAtBooks: opts.lastSyncedAtBooks ?? 0 },
  };
  vi.doMock('@/store/libraryStore', () => ({
    useLibraryStore: <T,>(selector?: (s: typeof libraryState) => T) =>
      selector ? selector(libraryState) : libraryState,
  }));
  vi.doMock('@/store/settingsStore', () => ({
    useSettingsStore: <T,>(selector?: (s: typeof settingsState) => T) =>
      selector ? selector(settingsState) : settingsState,
  }));
  vi.doMock('dayjs', () => ({
    default: () => ({ fromNow: () => '5 minutes ago' }),
  }));
  const { default: SyncButton } = await import('@/app/library/components/SyncButton');
  render(<SyncButton onPullLibrary={onPullLibrary} />);
};

describe('SyncButton', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('renders the "Never synced" tooltip when lastSyncedAtBooks is 0', async () => {
    await renderSyncButton(vi.fn(), { lastSyncedAtBooks: 0 });
    const btn = screen.getByRole('button');
    expect(btn.getAttribute('title')).toBe('Never synced');
    expect(btn.getAttribute('aria-label')).toBe('Never synced');
  });

  it('renders the "Synced X ago" tooltip when lastSyncedAtBooks is set', async () => {
    await renderSyncButton(vi.fn(), { lastSyncedAtBooks: Date.now() - 5 * 60 * 1000 });
    const btn = screen.getByRole('button');
    expect(btn.getAttribute('title')).toBe('Synced 5 minutes ago');
  });

  it('calls onPullLibrary(true, true) when clicked', async () => {
    const onPull = vi.fn();
    await renderSyncButton(onPull);
    fireEvent.click(screen.getByRole('button'));
    expect(onPull).toHaveBeenCalledWith(true, true);
  });

  it('is disabled and spinning while syncing', async () => {
    await renderSyncButton(vi.fn(), { isSyncing: true });
    const btn = screen.getByRole('button') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    // The icon child carries the spin class.
    const icon = btn.querySelector('svg');
    expect(icon?.getAttribute('class')).toContain('animate-reverse-spin');
  });

  it('is not spinning when idle', async () => {
    await renderSyncButton(vi.fn(), { isSyncing: false });
    const btn = screen.getByRole('button') as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    const icon = btn.querySelector('svg');
    expect(icon?.getAttribute('class') ?? '').not.toContain('animate-reverse-spin');
  });
});
