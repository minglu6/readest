/**
 * Tests for the DiscoveryHeader "收藏的书单" rail + per-chip follow star
 * (task `06-04-user-booklists`, slice 1).
 *
 * Covers: the followed rail = followedNames ∩ existing collections (a stale
 * follow whose books are gone is NOT rendered), the star toggles via
 * onToggleFollow without tripping the chip's onSelectCollection (stopPropagation),
 * and the star is hidden when the follow callback isn't wired.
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
    updatedAt: Date.now(),
    createdAt: Date.now(),
    ...overrides,
  }) as Book;

interface RenderOpts {
  followedNames?: Set<string>;
  onToggleFollow?: (name: string) => void;
  onSelectCollection?: (name: string) => void;
  onSelectTag?: (name: string) => void;
  onOpenShelf?: () => void;
}

const renderHeader = async (libraryBooks: Book[], opts: RenderOpts = {}) => {
  vi.resetModules();
  vi.doMock('@/hooks/useTranslation', () => ({
    useTranslation: () => (key: string) => key,
  }));
  // Mock BookCover so the rails don't pull next/image into jsdom.
  vi.doMock('@/components/BookCover', () => ({
    default: ({ book }: { book: Book }) => <div data-testid='cover'>{book.title}</div>,
  }));
  const { default: DiscoveryHeader } = await import('@/app/library/components/DiscoveryHeader');
  render(
    <DiscoveryHeader
      libraryBooks={libraryBooks}
      onOpenBook={vi.fn()}
      onShowDetails={vi.fn()}
      onSelectCollection={opts.onSelectCollection ?? vi.fn()}
      onSelectTag={opts.onSelectTag}
      followedNames={opts.followedNames}
      onToggleFollow={opts.onToggleFollow}
      onOpenShelf={opts.onOpenShelf}
    />,
  );
};

describe('DiscoveryHeader followed collections', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('renders a "Followed Collections" rail for followed names that still exist', async () => {
    const books = [
      makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] }),
      makeBook({ collections: [{ name: 'History', isFeatured: false }] }),
    ];
    await renderHeader(books, { followedNames: new Set(['Sci-Fi']) });

    const heading = screen.getByText('Followed Collections');
    expect(heading).toBeTruthy();
    // The followed rail (the section that owns that heading) shows Sci-Fi.
    const followedSection = heading.closest('section')!;
    expect(within(followedSection).getByText('Sci-Fi')).toBeTruthy();
    expect(within(followedSection).queryByText('History')).toBeNull();
  });

  it('does NOT render chips for a stale follow whose books are gone', async () => {
    // User follows "Gone" but no book carries that collection anymore — the
    // section still mounts (empty-state layout), but the stale name is absent.
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books, {
      followedNames: new Set(['Gone']),
      onToggleFollow: vi.fn(),
    });
    const followedSection = screen.getByText('Followed Collections').closest('section')!;
    expect(within(followedSection).queryByText('Gone')).toBeNull();
    expect(
      within(followedSection).getByText(
        'No followed collections yet. Star a collection to pin it here.',
      ),
    ).toBeTruthy();
    // Browse-by-collection still renders the real collection.
    expect(screen.getByText('Browse by Collection')).toBeTruthy();
  });

  it('keeps the followed rail mounted with an empty hint when nothing is followed', async () => {
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books, { followedNames: new Set(), onToggleFollow: vi.fn() });
    expect(screen.getByText('Followed Collections')).toBeTruthy();
    expect(
      screen.getByText('No followed collections yet. Star a collection to pin it here.'),
    ).toBeTruthy();
  });

  it('omits the followed rail when follow is not wired', async () => {
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books);
    expect(screen.queryByText('Followed Collections')).toBeNull();
  });

  it('clicking the star toggles follow without triggering onSelectCollection', async () => {
    const onToggleFollow = vi.fn();
    const onSelectCollection = vi.fn();
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books, {
      followedNames: new Set(),
      onToggleFollow,
      onSelectCollection,
    });

    // Unfollowed => the star's aria-label is "Follow Collection".
    const star = screen.getByLabelText('Follow Collection');
    fireEvent.click(star);
    expect(onToggleFollow).toHaveBeenCalledWith('Sci-Fi');
    // stopPropagation: the shelf filter must NOT fire from the star click.
    expect(onSelectCollection).not.toHaveBeenCalled();
  });

  it('clicking the chip body filters the shelf to that collection', async () => {
    const onSelectCollection = vi.fn();
    const books = [makeBook({ collections: [{ name: 'Poetry', isFeatured: false }] })];
    await renderHeader(books, { followedNames: new Set(), onSelectCollection });
    fireEvent.click(screen.getByText('Poetry'));
    expect(onSelectCollection).toHaveBeenCalledWith('Poetry');
  });

  it('a followed chip exposes an "Unfollow Collection" star', async () => {
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books, { followedNames: new Set(['Sci-Fi']), onToggleFollow: vi.fn() });
    // Both the followed rail chip and the browse-list chip render an unfollow star.
    expect(screen.getAllByLabelText('Unfollow Collection').length).toBeGreaterThanOrEqual(1);
  });

  it('hides the follow star entirely when the follow callback is not wired', async () => {
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    // No followedNames / onToggleFollow => canFollow is false.
    await renderHeader(books);
    expect(screen.queryByLabelText('Follow Collection')).toBeNull();
    expect(screen.queryByLabelText('Unfollow Collection')).toBeNull();
    // Browse list still renders.
    expect(screen.getByText('Browse by Collection')).toBeTruthy();
  });
});

describe('DiscoveryHeader weread-style layout order', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('puts resume reading and shelf shortcuts before recommendation rails', async () => {
    const books = [
      makeBook({
        title: 'Reading Now',
        progress: [30, 100],
        tags: ['Favourites'],
        collections: [{ name: 'Sci-Fi', isFeatured: false }],
      }),
      // A featured collection needs >= FEATURED_RAIL_MIN_BOOKS (3) before it gets
      // its own Recommended cover rail, so seed three featured picks here.
      makeBook({ title: 'Featured Pick 1', collections: [{ name: 'Editors', isFeatured: true }] }),
      makeBook({ title: 'Featured Pick 2', collections: [{ name: 'Editors', isFeatured: true }] }),
      makeBook({ title: 'Featured Pick 3', collections: [{ name: 'Editors', isFeatured: true }] }),
    ];
    await renderHeader(books, {
      onSelectTag: vi.fn(),
      followedNames: new Set(['Sci-Fi']),
      onToggleFollow: vi.fn(),
    });

    const continueHeading = screen.getByText('Continue Reading');
    const booklistsHeading = screen.getByText('My Booklists');
    const followedHeading = screen.getByText('Followed Collections');
    const browseHeading = screen.getByText('Browse by Collection');
    const recommendedHeading = screen.getByText('Recommended');

    expect(continueHeading.compareDocumentPosition(booklistsHeading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(booklistsHeading.compareDocumentPosition(followedHeading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(followedHeading.compareDocumentPosition(browseHeading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(browseHeading.compareDocumentPosition(recommendedHeading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

describe('DiscoveryHeader my booklists (personal tags)', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('renders a "My Booklists" rail with the user\'s tags and counts', async () => {
    const books = [
      makeBook({ tags: ['Favourites', 'Sci-Fi'] }),
      makeBook({ tags: ['Favourites'] }),
    ];
    await renderHeader(books, { onSelectTag: vi.fn() });

    const heading = screen.getByText('My Booklists');
    const section = heading.closest('section')!;
    expect(within(section).getByText('Favourites')).toBeTruthy();
    expect(within(section).getByText('Sci-Fi')).toBeTruthy();
    // Favourites appears on two books => count 2.
    const favChip = within(section).getByText('Favourites').closest('button')!;
    expect(within(favChip).getByText('2')).toBeTruthy();
  });

  it('clicking a booklist chip filters the shelf to that tag', async () => {
    const onSelectTag = vi.fn();
    const books = [makeBook({ tags: ['Favourites'] })];
    await renderHeader(books, { onSelectTag });
    fireEvent.click(screen.getByText('Favourites'));
    expect(onSelectTag).toHaveBeenCalledWith('Favourites');
  });

  it('does NOT render the rail when onSelectTag is not wired', async () => {
    const books = [makeBook({ tags: ['Favourites'] })];
    await renderHeader(books);
    expect(screen.queryByText('My Booklists')).toBeNull();
  });

  it('does NOT render the rail when there are no tags', async () => {
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    await renderHeader(books, { onSelectTag: vi.fn() });
    expect(screen.queryByText('My Booklists')).toBeNull();
  });
});

describe('DiscoveryHeader "My Shelf" entry', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('renders a "My Shelf" link beside Continue Reading when onOpenShelf is wired', async () => {
    const books = [makeBook({ title: 'Reading Now', progress: [30, 100] })];
    const onOpenShelf = vi.fn();
    await renderHeader(books, { onOpenShelf });

    const shelfLink = screen.getByText('My Shelf');
    // It lives in the Continue Reading section heading row.
    const section = screen.getByText('Continue Reading').closest('section')!;
    expect(within(section).getByText('My Shelf')).toBeTruthy();
    fireEvent.click(shelfLink);
    expect(onOpenShelf).toHaveBeenCalledTimes(1);
  });

  it('does NOT render the "My Shelf" link when onOpenShelf is not wired', async () => {
    const books = [makeBook({ title: 'Reading Now', progress: [30, 100] })];
    await renderHeader(books);
    expect(screen.queryByText('My Shelf')).toBeNull();
  });
});

describe('DiscoveryHeader excludes user-imported books from the 书库 catalog rails', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(cleanup);

  it('keeps a user-imported in-progress book OUT of Continue Reading (it lives in 书架)', async () => {
    // A private import must not surface in the 书库 (admin catalog) discovery —
    // only admin books do. The import is reachable via 我的书架.
    const books = [
      makeBook({ title: 'Admin In-Progress', progress: [30, 100] }),
      makeBook({ title: 'My Import In-Progress', progress: [40, 100], isUserImported: true }),
    ];
    await renderHeader(books, { onOpenShelf: vi.fn() });

    const section = screen.getByText('Continue Reading').closest('section')!;
    // (title renders twice — the mocked cover + the card title — so use *All*.)
    expect(within(section).getAllByText('Admin In-Progress').length).toBeGreaterThan(0);
    expect(within(section).queryByText('My Import In-Progress')).toBeNull();
  });

  it('still derives personal-booklist (tag) chips from imports, so a booklist can include them', async () => {
    // The exception: personal booklists are the user's own organisation, so the
    // chip derivation uses ALL books (incl. imports) — filtering by it shows them.
    const books = [makeBook({ title: 'My Import', isUserImported: true, tags: ['Imports'] })];
    await renderHeader(books, { onSelectTag: vi.fn() });

    const section = screen.getByText('My Booklists').closest('section')!;
    expect(within(section).getByText('Imports')).toBeTruthy();
  });

  it('keeps the "My Shelf" entry reachable even with no in-progress books', async () => {
    // No continue-reading books, but a collection rail keeps discovery rendered.
    // The Continue Reading section still renders (header-only) to host the shelf
    // link + an empty hint, so the shelf is always one tap away.
    const books = [makeBook({ collections: [{ name: 'Sci-Fi', isFeatured: false }] })];
    const onOpenShelf = vi.fn();
    await renderHeader(books, { onOpenShelf });

    expect(screen.getByText('Continue Reading')).toBeTruthy();
    expect(screen.getByText('My Shelf')).toBeTruthy();
    expect(
      screen.getByText('No books in progress yet. Open a book to start reading.'),
    ).toBeTruthy();
  });

  it('keeps Browse / Recommended / Recently Added mounted when the catalog is empty', async () => {
    // Only user-imported books → catalog rails have nothing to show, but the
    // module headings must still render with empty hints (not a blank gap).
    const books = [makeBook({ title: 'My Import', isUserImported: true })];
    await renderHeader(books, {
      onOpenShelf: vi.fn(),
      onSelectTag: vi.fn(),
      followedNames: new Set(),
      onToggleFollow: vi.fn(),
    });

    expect(screen.getByText('Browse by Collection')).toBeTruthy();
    expect(
      screen.getByText(
        'No collections yet. They appear once library books are filed into them.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Recommended')).toBeTruthy();
    expect(screen.getByText('Recently Added')).toBeTruthy();
    expect(
      screen.getByText('No new titles yet. Check back when the library adds books.'),
    ).toBeTruthy();
    expect(screen.getByText('My Booklists')).toBeTruthy();
    expect(screen.getByText('Followed Collections')).toBeTruthy();
  });
});
