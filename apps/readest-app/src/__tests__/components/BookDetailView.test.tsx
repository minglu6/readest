import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';

import { Book } from '@/types/book';
import BookDetailView from '@/components/metadata/BookDetailView';
import { DropdownProvider } from '@/context/DropdownContext';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

// The cloud-transfer icons are gated on BOTH the import flag AND provenance
// (`book.isUserImported`): only the user's OWN imported books expose manual
// upload/download to their personal cloud — admin 书库 books stay clean. We mock
// the import hook so each test can drive the enabled/disabled branches.
const mockImportEnabled = vi.fn<() => boolean>(() => false);
vi.mock('@/hooks/useImportEnabled', () => ({
  useImportEnabled: () => mockImportEnabled(),
}));

vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({
    settings: {
      metadataSeriesCollapsed: true,
      metadataOthersCollapsed: true,
      metadataDescriptionCollapsed: true,
    },
  }),
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {}, appService: null }),
}));

vi.mock('@/helpers/settings', () => ({
  saveSysSettings: vi.fn(),
}));

vi.mock('@/components/BookCover', () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock('@/hooks/useResponsiveSize', () => ({
  useResponsiveSize: (n: number) => n,
  useDefaultIconSize: () => 20,
}));

vi.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    // biome-ignore lint/a11y/useAltText: test mock
    return <img {...props} />;
  },
}));

afterEach(() => {
  cleanup();
  mockImportEnabled.mockReturnValue(false);
});

const makeBook = (overrides?: Partial<Book>): Book =>
  ({
    hash: 'abc123',
    title: 'Test Book',
    author: 'Test Author',
    format: 'EPUB',
    coverImageUrl: 'https://example.com/cover.jpg',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    downloadedAt: Date.now(),
    uploadedAt: Date.now(),
    ...overrides,
  }) as Book;

const renderView = (extra?: Partial<React.ComponentProps<typeof BookDetailView>>) =>
  render(
    <DropdownProvider>
      <BookDetailView
        book={makeBook()}
        metadata={null}
        fileSize={1024}
        onDelete={vi.fn()}
        onDeleteCloudBackup={vi.fn()}
        onDeleteLocalCopy={vi.fn()}
        {...extra}
      />
    </DropdownProvider>,
  );

describe('BookDetailView delete dropdown layout', () => {
  it('places dropdown-center on the parent dropdown so the menu stays in flow', () => {
    const { container } = renderView();
    const toggle = container.querySelector('button[aria-label="Delete Book Options"]');
    expect(toggle).toBeTruthy();
    fireEvent.click(toggle!);

    // The parent <details> should center its absolutely positioned content.
    const details = container.querySelector('details.dropdown');
    expect(details).toBeTruthy();
    expect(details!.className).toContain('dropdown-center');

    // The inner menu must NOT carry dropdown-center (which would force
    // position: absolute on it and detach the menu from its anchor — the bug
    // reported in https://github.com/readest/readest/issues/3940 where the
    // menu shifted to the right when items were clicked).
    const menu = container.querySelector('.delete-menu');
    expect(menu).toBeTruthy();
    expect(menu!.className).not.toContain('dropdown-center');
    // It should keep position: relative via the !relative override so it
    // anchors against the centered parent.
    expect(menu!.className).toContain('!relative');
  });
});

describe('BookDetailView export gating', () => {
  it('does not render the "Export Book" icon when export is disabled', () => {
    // `useExportEnabled` is hardcoded `false` for the iSungrow MVP — even
    // though `onExport` is provided AND the book has `downloadedAt`, the
    // icon must stay out of the DOM. This is the visible half of the
    // five-entry export ban; the service-layer `exportBook` short-circuit
    // is the safety net.
    const { queryByTitle } = renderView({ onExport: vi.fn() });
    expect(queryByTitle('Export Book')).toBeNull();
  });
});

describe('BookDetailView cloud-transfer gating', () => {
  it('hides the "Upload to Cloud" icon in readonly mode (importEnabled === false)', () => {
    // Readonly iSungrow deployment: even though `onUpload` is provided AND the
    // book has `downloadedAt`, the upload entry must stay out of the DOM. This
    // is the leaked entry point the BookItem.tsx gate already closed.
    mockImportEnabled.mockReturnValue(false);
    const { queryByLabelText } = renderView({ onUpload: vi.fn(), onDownload: vi.fn() });
    expect(queryByLabelText('Upload to Cloud')).toBeNull();
  });

  it('shows the "Upload to Cloud" icon for a user-imported book when import is enabled', () => {
    mockImportEnabled.mockReturnValue(true);
    const { queryByLabelText } = renderView({
      book: makeBook({ isUserImported: true }),
      onUpload: vi.fn(),
      onDownload: vi.fn(),
    });
    expect(queryByLabelText('Upload to Cloud')).toBeTruthy();
  });

  it('does not gate the upload icon on a book without a local copy even when import is enabled', () => {
    // The pre-existing `book.downloadedAt && onUpload` guard must still hold:
    // import being enabled never makes an upload icon appear for a user-imported
    // book that has no downloaded copy to push.
    mockImportEnabled.mockReturnValue(true);
    const { queryByLabelText } = renderView({
      book: makeBook({ isUserImported: true, downloadedAt: undefined }),
      onUpload: vi.fn(),
      onDownload: vi.fn(),
    });
    expect(queryByLabelText('Upload to Cloud')).toBeNull();
  });

  it('hides the "Download from Cloud" icon in readonly mode (importEnabled === false)', () => {
    // Readonly iSungrow deployment: opening a book auto-downloads it on demand,
    // so the manual download/re-download entry is redundant and must stay out
    // of the DOM even though `onDownload` is provided and the book is uploaded.
    mockImportEnabled.mockReturnValue(false);
    const { queryByTitle } = renderView({ onUpload: vi.fn(), onDownload: vi.fn() });
    expect(queryByTitle('Download from Cloud')).toBeNull();
  });

  it('shows the "Download from Cloud" icon for a user-imported book when import is enabled', () => {
    mockImportEnabled.mockReturnValue(true);
    const { queryByTitle } = renderView({
      book: makeBook({ isUserImported: true }),
      onUpload: vi.fn(),
      onDownload: vi.fn(),
    });
    expect(queryByTitle('Download from Cloud')).toBeTruthy();
  });

  it('hides both cloud icons on an admin 书库 book even when import is enabled', () => {
    // Provenance gate: a book the user did NOT import (admin-pushed) shows no
    // manual upload/download — it auto-downloads on open and is already in the
    // cloud, so its detail view stays clean (Edit / Delete only).
    mockImportEnabled.mockReturnValue(true);
    const { queryByLabelText, queryByTitle } = renderView({
      book: makeBook({ isUserImported: false }),
      onUpload: vi.fn(),
      onDownload: vi.fn(),
    });
    expect(queryByLabelText('Upload to Cloud')).toBeNull();
    expect(queryByTitle('Download from Cloud')).toBeNull();
  });

  it('leaves only Edit and Delete actions in readonly mode', () => {
    // The full readonly action set: Edit + Delete stay; both cloud-transfer
    // buttons and Export (its own `exportEnabled` gate, also false) are gone.
    mockImportEnabled.mockReturnValue(false);
    const { queryByTitle, queryByLabelText } = renderView({
      onEdit: vi.fn(),
      onUpload: vi.fn(),
      onDownload: vi.fn(),
      onExport: vi.fn(),
    });
    expect(queryByTitle('Edit Metadata')).toBeTruthy();
    expect(queryByLabelText('Delete Book Options')).toBeTruthy();
    expect(queryByTitle('Download from Cloud')).toBeNull();
    expect(queryByLabelText('Upload to Cloud')).toBeNull();
    expect(queryByTitle('Export Book')).toBeNull();
  });
});

describe('BookDetailView reading-decision panel', () => {
  it('renders progress percentage, status badge, shelf marker and last-updated', () => {
    const { container, getByText } = renderView({
      book: makeBook({
        progress: [30, 100], // 30%
        readingStatus: 'reading',
        addedToShelfAt: Date.now(),
      }),
    });

    // Progress percent + an accessible progressbar (not text/colour alone).
    expect(getByText('30%')).toBeTruthy();
    const bar = container.querySelector('.reading-state [role="progressbar"]');
    expect(bar).toBeTruthy();
    expect(bar!.getAttribute('aria-valuenow')).toBe('30');

    // Reading-status badge + shelf marker both render.
    expect(getByText('Reading')).toBeTruthy();
    expect(getByText('On Shelf')).toBeTruthy();

    // "Last updated" label is shown (the value is locale-formatted, so only
    // assert the honest label, never a fake "last read").
    expect(getByText(/Last updated/)).toBeTruthy();
  });

  it('renders collection (featured) and personal-booklist chips under "Belongs to"', () => {
    const { container, getByText } = renderView({
      book: makeBook({
        collections: [
          { name: 'Editor Picks', isFeatured: true },
          { name: 'Newsletter', isFeatured: false },
        ],
        tags: ['Weekend Reads'],
      }),
    });

    const belongsTo = container.querySelector('.belongs-to');
    expect(belongsTo).toBeTruthy();
    expect(getByText('Belongs to')).toBeTruthy();
    expect(getByText('Editor Picks')).toBeTruthy();
    expect(getByText('Newsletter')).toBeTruthy();
    expect(getByText('Weekend Reads')).toBeTruthy();
  });

  it('degrades gracefully when there is no progress, status, shelf or booklist', () => {
    const { container, getByText } = renderView({
      book: makeBook({
        progress: undefined,
        readingStatus: undefined,
        addedToShelfAt: undefined,
        collections: undefined,
        tags: undefined,
      }),
    });

    // No progress => "Not started", no progressbar bar, no status badge.
    expect(getByText('Not started')).toBeTruthy();
    expect(container.querySelector('.reading-state [role="progressbar"]')).toBeNull();
    expect(container.querySelector('.reading-state [role="status"]')).toBeNull();

    // No shelf marker and the whole "Belongs to" block is omitted.
    expect(container.textContent).not.toContain('On Shelf');
    expect(container.querySelector('.belongs-to')).toBeNull();
  });
});
