/**
 * Tests for AddToBooklistModal — the personal-booklist (M:N `book.tags`)
 * membership editor (task `06-04-user-booklists`, slice 2).
 *
 * Covers: adding a tag to all selected books, removing a tag (uncheck) from all
 * selected books, creating a new booklist, the tri-state checkbox reflecting a
 * partial selection, and that confirm persists via setLibrary + saveLibraryBooks
 * while leaving unmanaged tags untouched.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import type { Book } from '@/types/book';

const makeBook = (overrides?: Partial<Book>): Book =>
  ({
    hash: Math.random().toString(36).slice(2),
    title: 'A Book',
    author: 'An Author',
    format: 'epub',
    updatedAt: 1,
    createdAt: 1,
    ...overrides,
  }) as Book;

interface RenderResult {
  setLibrary: ReturnType<typeof vi.fn>;
  saveLibraryBooks: ReturnType<typeof vi.fn>;
  onConfirm: ReturnType<typeof vi.fn>;
  onCancel: ReturnType<typeof vi.fn>;
}

const renderModal = async (
  libraryBooks: Book[],
  selectedBooks: string[],
): Promise<RenderResult> => {
  vi.resetModules();
  const setLibrary = vi.fn();
  const saveLibraryBooks = vi.fn();
  const onConfirm = vi.fn();
  const onCancel = vi.fn();

  vi.doMock('@/hooks/useTranslation', () => ({
    useTranslation: () => (key: string) => key,
  }));
  vi.doMock('@/context/EnvContext', () => ({
    useEnv: () => ({ appService: { saveLibraryBooks } }),
  }));
  vi.doMock('@/store/libraryStore', () => ({
    useLibraryStore: () => ({ setLibrary }),
  }));
  vi.doMock('@/hooks/useResponsiveSize', () => ({
    useResponsiveSize: (n: number) => n,
  }));
  vi.doMock('@/hooks/useKeyDownActions', () => ({
    useKeyDownActions: () => ({ current: null }),
  }));

  const { default: AddToBooklistModal } =
    await import('@/app/library/components/AddToBooklistModal');
  render(
    <AddToBooklistModal
      libraryBooks={libraryBooks}
      selectedBooks={selectedBooks}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  return { setLibrary, saveLibraryBooks, onConfirm, onCancel };
};

describe('AddToBooklistModal', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('lists existing booklists derived from book tags', async () => {
    const books = [makeBook({ tags: ['Favourites'] }), makeBook({ tags: ['Sci-Fi'] })];
    await renderModal(books, [books[0]!.hash]);
    const list = document.querySelector('.booklists-list')!;
    expect(within(list as HTMLElement).getByText('Favourites')).toBeTruthy();
    expect(within(list as HTMLElement).getByText('Sci-Fi')).toBeTruthy();
  });

  it('adds an unchecked tag to all selected books on confirm', async () => {
    const a = makeBook({ tags: ['Sci-Fi'] });
    const b = makeBook({ tags: ['Sci-Fi'] });
    const books = [a, b, makeBook({ tags: ['Favourites'] })];
    const { setLibrary, saveLibraryBooks } = await renderModal(books, [a.hash, b.hash]);

    // "Favourites" exists but neither selected book has it => unchecked.
    fireEvent.click(screen.getByText('Favourites'));
    fireEvent.click(screen.getByText('Confirm'));

    expect(a.tags).toContain('Favourites');
    expect(b.tags).toContain('Favourites');
    // Existing tag is preserved.
    expect(a.tags).toContain('Sci-Fi');
    expect(setLibrary).toHaveBeenCalledTimes(1);
    expect(saveLibraryBooks).toHaveBeenCalledTimes(1);
  });

  it('removes a checked tag from all selected books when unchecked', async () => {
    const a = makeBook({ tags: ['Favourites', 'Sci-Fi'] });
    const b = makeBook({ tags: ['Favourites'] });
    const books = [a, b];
    await renderModal(books, [a.hash, b.hash]);

    // Both books have "Favourites" => starts checked. Uncheck it to remove.
    fireEvent.click(screen.getByText('Favourites'));
    fireEvent.click(screen.getByText('Confirm'));

    expect(a.tags).not.toContain('Favourites');
    expect(b.tags).not.toContain('Favourites');
    // The other tag on a is untouched.
    expect(a.tags).toContain('Sci-Fi');
  });

  it('creates a new booklist and applies it to selected books', async () => {
    const a = makeBook({ tags: [] });
    const books = [a];
    await renderModal(books, [a.hash]);

    const input = screen.getByPlaceholderText('New Booklist');
    fireEvent.change(input, { target: { value: 'Summer' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByText('Confirm'));

    expect(a.tags).toContain('Summer');
  });

  it('commits a typed-but-not-added draft on confirm', async () => {
    const a = makeBook({ tags: [] });
    const books = [a];
    await renderModal(books, [a.hash]);

    const input = screen.getByPlaceholderText('New Booklist');
    // Type a name but DON'T press Enter / click +.
    fireEvent.change(input, { target: { value: 'Pending' } });
    fireEvent.click(screen.getByText('Confirm'));

    expect(a.tags).toContain('Pending');
  });

  it('shows a partial (indeterminate) tag as not-checked so confirm leaves it intact', async () => {
    const a = makeBook({ tags: ['Favourites'] });
    const b = makeBook({ tags: [] });
    const books = [a, b];
    const { setLibrary } = await renderModal(books, [a.hash, b.hash]);

    // "Favourites" is on a but not b => 'some' (indeterminate), unchecked.
    // Confirming without touching it must NOT change membership.
    fireEvent.click(screen.getByText('Confirm'));
    expect(a.tags).toContain('Favourites');
    expect(b.tags ?? []).not.toContain('Favourites');
    // No changes => no persistence.
    expect(setLibrary).not.toHaveBeenCalled();
  });

  it('does not persist when nothing changed', async () => {
    const a = makeBook({ tags: ['Favourites'] });
    const books = [a];
    const { setLibrary, saveLibraryBooks, onConfirm } = await renderModal(books, [a.hash]);
    fireEvent.click(screen.getByText('Confirm'));
    expect(setLibrary).not.toHaveBeenCalled();
    expect(saveLibraryBooks).not.toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
