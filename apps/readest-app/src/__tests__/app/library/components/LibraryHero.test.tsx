/**
 * Tests for the compact library entry panel: the prominent search box + capsule
 * shortcuts rendered above the discovery rails in the default browsing state.
 *
 * Covers: search affordance renders, search submit drives the `q` param via
 * navigateToLibrary, recent searches persist to localStorage and surface as
 * capsules, and the collection fallback when there is no search history.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import type { Book } from '@/types/book';

const navigateToLibrary = vi.fn();
const routerReplace = vi.fn();

const makeBook = (overrides?: Partial<Book>): Book =>
  ({
    hash: Math.random().toString(36).slice(2),
    title: 'A Book',
    author: 'An Author',
    format: 'epub',
    updatedAt: Date.now(),
    createdAt: Date.now(),
    ...overrides,
  }) as Book;

const renderHero = async (libraryBooks: Book[]) => {
  vi.resetModules();
  vi.doMock('@/hooks/useTranslation', () => ({
    useTranslation: () => (key: string, options?: Record<string, string | number>) =>
      options ? key.replace(/{{(\w+)}}/g, (_m, name) => String(options[name] ?? '')) : key,
  }));
  vi.doMock('next/navigation', () => ({
    useRouter: () => ({ replace: routerReplace, push: vi.fn() }),
    useSearchParams: () => new URLSearchParams(''),
  }));
  vi.doMock('@/utils/nav', () => ({ navigateToLibrary }));
  const { default: LibraryHero } = await import('@/app/library/components/LibraryHero');
  render(<LibraryHero libraryBooks={libraryBooks} />);
};

describe('LibraryHero', () => {
  beforeEach(() => {
    vi.resetModules();
    navigateToLibrary.mockClear();
    routerReplace.mockClear();
    localStorage.clear();
  });
  afterEach(cleanup);

  it('renders the compact search box without the old oversized greeting', async () => {
    await renderHero([makeBook()]);
    expect(screen.getByPlaceholderText('Search Books...')).toBeTruthy();
    expect(screen.queryByText('Your Library')).toBeNull();
    expect(screen.queryByText('Find your next read')).toBeNull();
  });

  it('submitting the search box drives the q param via navigateToLibrary', async () => {
    await renderHero([makeBook()]);
    const input = screen.getByPlaceholderText('Search Books...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'dune' } });
    fireEvent.submit(input.closest('form')!);
    expect(navigateToLibrary).toHaveBeenCalledTimes(1);
    const params = navigateToLibrary.mock.calls[0]![1] as string;
    expect(params).toContain('q=dune');
  });

  it('persists submitted searches to localStorage and shows them as capsules', async () => {
    await renderHero([makeBook()]);
    const input = screen.getByPlaceholderText('Search Books...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'sci-fi' } });
    fireEvent.submit(input.closest('form')!);
    const saved = JSON.parse(localStorage.getItem('library-recent-searches') ?? '[]');
    expect(saved).toEqual(['sci-fi']);
    // The "Recent Searches" label appears once a search exists.
    expect(screen.getByText('Recent Searches')).toBeTruthy();
    expect(screen.getByText('sci-fi')).toBeTruthy();
  });

  it('falls back to the largest collections as "Popular" capsules with no history', async () => {
    const books = [
      makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] }),
      makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] }),
      makeBook({ collections: [{ name: 'History', isFeatured: false }] }),
    ];
    await renderHero(books);
    expect(screen.getByText('Popular')).toBeTruthy();
    expect(screen.getByText('Sci-Fi')).toBeTruthy();
    expect(screen.getByText('History')).toBeTruthy();
  });

  it('clicking a popular capsule searches for that collection', async () => {
    const books = [makeBook({ collections: [{ name: 'Poetry', isFeatured: false }] })];
    await renderHero(books);
    fireEvent.click(screen.getByText('Poetry'));
    expect(navigateToLibrary).toHaveBeenCalledTimes(1);
    const params = navigateToLibrary.mock.calls[0]![1] as string;
    expect(params).toContain('q=Poetry');
  });
});
