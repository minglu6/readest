import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

import { Book } from '@/types/book';
import { LibraryViewModeType, LibraryCoverFitType } from '@/types/settings';
import BookItem from '@/app/library/components/BookItem';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

// `useImportEnabled` is the readonly gate. The real hook is a hardcoded `false`
// for the iSungrow readonly MVP; we mock it so each test can drive both the
// readonly (false) and import-enabled (true) branches.
const mockImportEnabled = vi.fn<() => boolean>(() => false);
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
  mockImportEnabled.mockReturnValue(false);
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
    // Default = an admin-published, not-yet-downloaded card: this is the
    // metadata-only state that surfaces the "Not Downloaded" badge + the
    // manual download icon in import-enabled deployments.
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
      handleBookDownload={vi.fn()}
      showBookDetailsModal={vi.fn()}
      {...extra}
    />,
  );

describe('BookItem readonly download-hint gating', () => {
  it('hides the "Not Downloaded" badge and the manual download icon in readonly mode', () => {
    // Readonly iSungrow deployment: opening a book auto-downloads it on demand,
    // so the "Not Downloaded" badge and the manual download button are both
    // redundant and must stay out of the DOM for a not-yet-downloaded card.
    mockImportEnabled.mockReturnValue(false);
    const { queryByLabelText } = renderItem();
    expect(queryByLabelText('Not Downloaded')).toBeNull();
    expect(queryByLabelText('Download Book')).toBeNull();
  });

  it('shows the "Not Downloaded" badge and the manual download icon when import is enabled', () => {
    mockImportEnabled.mockReturnValue(true);
    const { queryByLabelText } = renderItem();
    expect(queryByLabelText('Not Downloaded')).toBeTruthy();
    expect(queryByLabelText('Download Book')).toBeTruthy();
  });

  it('never shows the manual upload icon in readonly mode (unchanged behavior)', () => {
    // A downloaded-but-not-uploaded book would surface the upload icon in an
    // import-enabled build; readonly keeps it hidden — the existing upload gate
    // must remain intact.
    mockImportEnabled.mockReturnValue(false);
    const { queryByLabelText } = renderItem({
      book: makeBook({ uploadedAt: undefined, downloadedAt: Date.now() }),
    });
    expect(queryByLabelText('Upload Book')).toBeNull();
  });

  it('keeps the book details button visible in readonly mode', () => {
    // Only the download hints are removed — the info/details entry stays.
    mockImportEnabled.mockReturnValue(false);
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
