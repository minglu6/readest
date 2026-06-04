import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

import { Book } from '@/types/book';
import { LibraryViewModeType, LibraryCoverFitType } from '@/types/settings';
import BookItem from '@/app/library/components/BookItem';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

// `useImportEnabled` gates the import/upload plumbing. The real hook is now a
// hardcoded `true` (iSungrow hybrid model — users may import their own books);
// we mock it so tests can drive both the enabled (true) and disabled (false)
// branches. Defaults to true to match production.
const mockImportEnabled = vi.fn<() => boolean>(() => true);
vi.mock('@/hooks/useImportEnabled', () => ({
  useImportEnabled: () => mockImportEnabled(),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: { autoUpload: true },
  }),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { isMobile: false, hasContextMenu: false } }),
}));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' } }),
}));

// `useSearchParams` drives the shelf-vs-browse split: reading progress is a
// "my shelf" affordance (weread-style) and only renders in the dedicated shelf
// view (?shelf=1), never in the browse/书库 catalog grid. Default = browse.
const mockSearchParams = vi.fn<() => URLSearchParams>(() => new URLSearchParams());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => mockSearchParams(),
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (n: number) => n,
}));

vi.mock('@/utils/nav', () => ({
  navigateToLogin: vi.fn(),
}));

vi.mock('@/components/BookCover', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('@/app/library/components/ReadingProgress', () => ({
  __esModule: true,
  default: () => <div data-testid='reading-progress' />,
}));

afterEach(() => {
  cleanup();
  mockImportEnabled.mockReturnValue(true);
  mockSearchParams.mockReturnValue(new URLSearchParams());
});

const makeBook = (overrides?: Partial<Book>): Book =>
  ({
    hash: 'abc123',
    title: 'Test Book',
    author: 'Test Author',
    format: 'EPUB',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    // Default = an admin-pushed 书库 book (uploaded by admin, not yet downloaded
    // locally, not the user's own import). The hybrid model keeps these clean:
    // no private badge, no transfer buttons (auto-download on open).
    uploadedAt: Date.now(),
    downloadedAt: undefined,
    ...overrides,
  }) as Book;

const renderItem = (extra?: Partial<React.ComponentProps<typeof BookItem>>) =>
  render(
    <BookItem
      book={makeBook()}
      mode={'grid' as LibraryViewModeType}
      coverFit={'crop' as LibraryCoverFitType}
      isSelectMode={false}
      bookSelected={false}
      transferProgress={null}
      handleBookUpload={vi.fn()}
      showBookDetailsModal={vi.fn()}
      {...extra}
    />,
  );

describe('BookItem hybrid import (private lock badge + provenance-gated upload)', () => {
  it('never shows the legacy "Not Downloaded" badge or a manual download button', () => {
    // Both were removed: every book auto-downloads on open, so there is no
    // "metadata-only, click to download" affordance to advertise. Admin 书库
    // cards stay clean even with import globally enabled.
    const { queryByLabelText } = renderItem({ book: makeBook({ isUserImported: false }) });
    expect(queryByLabelText('Not Downloaded')).toBeNull();
    expect(queryByLabelText('Download Book')).toBeNull();
  });

  it('shows the private lock badge on a user-imported book', () => {
    const { queryByLabelText } = renderItem({ book: makeBook({ isUserImported: true }) });
    expect(queryByLabelText('Private')).toBeTruthy();
  });

  it('hides the private lock badge on an admin 书库 book', () => {
    const { queryByLabelText } = renderItem({ book: makeBook({ isUserImported: false }) });
    expect(queryByLabelText('Private')).toBeNull();
  });

  it('offers cloud upload for a user-imported book not yet in the cloud', () => {
    // The user's own local book that has not been pushed yet → upload affordance
    // so they can sync it to their personal cloud for cross-device reading.
    const { queryByLabelText } = renderItem({
      book: makeBook({ isUserImported: true, uploadedAt: undefined, downloadedAt: Date.now() }),
    });
    expect(queryByLabelText('Upload Book')).toBeTruthy();
  });

  it('hides cloud upload once the user-imported book is already uploaded', () => {
    const { queryByLabelText } = renderItem({
      book: makeBook({ isUserImported: true, uploadedAt: Date.now(), downloadedAt: Date.now() }),
    });
    expect(queryByLabelText('Upload Book')).toBeNull();
  });

  it('never shows upload/download on admin 书库 books (clean catalog)', () => {
    const { queryByLabelText } = renderItem({
      book: makeBook({ isUserImported: false, uploadedAt: Date.now(), downloadedAt: undefined }),
    });
    expect(queryByLabelText('Upload Book')).toBeNull();
    expect(queryByLabelText('Download Book')).toBeNull();
  });

  it('hides the upload button when import is globally disabled', () => {
    // Defensive: even a user-imported book hides the upload UI when the
    // import/upload plumbing is off, so the button never points at a dead path.
    mockImportEnabled.mockReturnValue(false);
    const { queryByLabelText } = renderItem({
      book: makeBook({ isUserImported: true, uploadedAt: undefined, downloadedAt: Date.now() }),
    });
    expect(queryByLabelText('Upload Book')).toBeNull();
  });

  it('keeps the book details button visible', () => {
    const { queryByLabelText } = renderItem();
    expect(queryByLabelText('Show Book Details')).toBeTruthy();
  });
});

describe('BookItem reading-progress gating (shelf vs browse)', () => {
  it('hides reading progress in the browse/书库 grid (no ?shelf=1)', () => {
    // The browse grid (书库) presents books as a clean catalog — weread's 书城
    // shows no personal progress. A book with progress must render no progress
    // bar here.
    mockSearchParams.mockReturnValue(new URLSearchParams());
    const { queryByTestId } = renderItem({
      book: makeBook({ progress: [10, 100] }),
    });
    expect(queryByTestId('reading-progress')).toBeNull();
  });

  it('shows reading progress in the dedicated shelf view (?shelf=1)', () => {
    // The shelf view (书架) is the user's own reading shelf — weread shows each
    // book's progress there. A book with progress must render its progress bar.
    mockSearchParams.mockReturnValue(new URLSearchParams('shelf=1'));
    const { queryByTestId } = renderItem({
      book: makeBook({ progress: [10, 100] }),
    });
    expect(queryByTestId('reading-progress')).toBeTruthy();
  });
});
