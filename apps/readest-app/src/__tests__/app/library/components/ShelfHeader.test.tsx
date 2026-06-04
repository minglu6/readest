/**
 * Tests for the shelf-view header (phase ③ of the shelf/library split).
 *
 * The shelf header owns the three "shelf-only" affordances the user asked to
 * group there (weread-style):
 *  - the "我的书架" title + "返回书库" link,
 *  - the shelf search box (drives the same `q` URL param the library search
 *    uses, debounced via navigateToLibrary),
 *  - the sync entry (`SyncButton` + "Synced X ago" status), moved out of the
 *    titlebar so sync lives only in the shelf view.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const navigateToLibrary = vi.fn();
const routerReplace = vi.fn();

const renderShelfHeader = async (opts: { q?: string; onClose?: () => void } = {}) => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.doMock('@/hooks/useTranslation', () => ({
    useTranslation: () => (key: string, options?: Record<string, string | number>) =>
      options ? key.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? '')) : key,
  }));
  vi.doMock('next/navigation', () => ({
    useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(opts.q ? `shelf=1&q=${opts.q}` : 'shelf=1'),
  }));
  vi.doMock('@/utils/nav', () => ({ navigateToLibrary }));
  vi.doMock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: () => 18 }));
  // SyncButton pulls from the existing stores; stub them so the moved button
  // keeps reading the same last-synced source (settings.lastSyncedAtBooks).
  const libraryState = { isSyncing: false };
  const settingsState = { settings: { lastSyncedAtBooks: 0 } };
  vi.doMock('@/store/libraryStore', () => ({
    useLibraryStore: <T,>(selector?: (s: typeof libraryState) => T) =>
      selector ? selector(libraryState) : libraryState,
  }));
  vi.doMock('@/store/settingsStore', () => ({
    useSettingsStore: <T,>(selector?: (s: typeof settingsState) => T) =>
      selector ? selector(settingsState) : settingsState,
  }));
  const onClose = opts.onClose ?? vi.fn();
  const onPullLibrary = vi.fn();
  const { default: ShelfHeader } = await import('@/app/library/components/ShelfHeader');
  render(<ShelfHeader onClose={onClose} onPullLibrary={onPullLibrary} />);
  return { onClose, onPullLibrary };
};

describe('ShelfHeader', () => {
  beforeEach(() => {
    vi.resetModules();
    navigateToLibrary.mockClear();
    routerReplace.mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders the "My Shelf" title and a "Back to Library" control', async () => {
    await renderShelfHeader();
    expect(screen.getByText('My Shelf')).toBeTruthy();
    expect(screen.getByText('Back to Library')).toBeTruthy();
  });

  it('clicking "Back to Library" invokes onClose', async () => {
    const { onClose } = await renderShelfHeader();
    fireEvent.click(screen.getByText('Back to Library'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders the shelf search box', async () => {
    await renderShelfHeader();
    expect(screen.getByPlaceholderText('Search my shelf')).toBeTruthy();
  });

  it('typing in the search box drives the q param via navigateToLibrary (debounced)', async () => {
    await renderShelfHeader();
    const input = screen.getByPlaceholderText('Search my shelf') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'dune' } });
    // Debounced — no navigation until the timer fires.
    expect(navigateToLibrary).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(navigateToLibrary).toHaveBeenCalledTimes(1);
    const params = navigateToLibrary.mock.calls[0]![1] as string;
    expect(params).toContain('q=dune');
    // The shelf view must be preserved while searching.
    expect(params).toContain('shelf=1');
  });

  it('clearing the search box drops the q param (back to full shelf)', async () => {
    await renderShelfHeader({ q: 'dune' });
    const input = screen.getByPlaceholderText('Search my shelf') as HTMLInputElement;
    expect(input.value).toBe('dune');
    fireEvent.change(input, { target: { value: '' } });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(navigateToLibrary).toHaveBeenCalledTimes(1);
    const params = navigateToLibrary.mock.calls[0]![1] as string;
    expect(params).not.toContain('q=');
    expect(params).toContain('shelf=1');
  });

  it('renders the sync entry (moved out of the titlebar) with its last-synced label', async () => {
    await renderShelfHeader();
    // The sync control surfaces the same "Never synced" / "Synced X ago" label
    // it showed in the titlebar — sourced from settings.lastSyncedAtBooks.
    const syncButton = screen.getByLabelText('Never synced');
    expect(syncButton).toBeTruthy();
  });
});
