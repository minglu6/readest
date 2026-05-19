import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

import ExportMarkdownDialog from '@/app/reader/components/annotator/ExportMarkdownDialog';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: {} }),
}));

vi.mock('@/store/readerStore', () => ({
  useReaderStore: () => ({
    getViewSettings: () => ({}),
  }),
}));

vi.mock('@/helpers/settings', () => ({
  saveViewSettings: vi.fn(),
}));

vi.mock('@/utils/note', () => ({
  renderNoteTemplate: vi.fn().mockReturnValue(''),
  formatBlockQuote: vi.fn().mockReturnValue(''),
}));

vi.mock('@/utils/deeplink', () => ({
  buildAnnotationAppUrl: vi.fn().mockReturnValue(''),
  buildAnnotationWebUrl: vi.fn().mockReturnValue(''),
}));

vi.mock('marked', () => ({
  marked: { parse: vi.fn().mockReturnValue('') },
}));

vi.mock('@/components/Dialog', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid='export-dialog'>{children}</div>
  ),
}));

afterEach(() => cleanup());

describe('ExportMarkdownDialog export gating', () => {
  it('renders nothing when export is disabled (defense in depth)', () => {
    // The Annotator parent already gates the mount on `useExportEnabled`,
    // but the dialog itself must also refuse to render so any stray
    // mount-by-mistake produces an empty subtree instead of an export UI.
    const { queryByTestId } = render(
      <ExportMarkdownDialog
        bookKey='book-1'
        isOpen
        bookHash='hash-1'
        bookTitle='Title'
        bookAuthor='Author'
        booknotes={[]}
        booknoteGroups={{}}
        onCancel={vi.fn()}
        onExport={vi.fn()}
      />,
    );
    expect(queryByTestId('export-dialog')).toBeNull();
  });
});
