import clsx from 'clsx';
import * as React from 'react';
import { useMemo } from 'react';
import { PiCaretRight, PiStar, PiStarFill } from 'react-icons/pi';
import { LuBookmark } from 'react-icons/lu';

import { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { formatAuthors } from '@/utils/book';
import BookCover from '@/components/BookCover';
import {
  CollectionSummary,
  TagSummary,
  deriveCollections,
  deriveDiscoveryRails,
  deriveTags,
  getProgressPercentage,
} from '../utils/libraryUtils';

interface DiscoveryHeaderProps {
  /** The full (non-deleted) library; all rails are derived from this. */
  libraryBooks: Book[];
  /** Open a book in the reader (reuses the library page's open logic). */
  onOpenBook: (book: Book) => void;
  /** Show the details modal for a book. */
  onShowDetails: (book: Book) => void;
  /** Filter the bookshelf down to a single collection (by name). */
  onSelectCollection: (collectionName: string) => void;
  /** Filter the bookshelf down to a single personal booklist (by tag). */
  onSelectTag?: (tagName: string) => void;
  /** Collection names the user follows (drives the star + "收藏的书单" rail). */
  followedNames?: Set<string>;
  /** Follow / unfollow a collection by name (optimistic; never throws). */
  onToggleFollow?: (collectionName: string) => void;
  /**
   * Open the dedicated shelf view (weread-style "我的书架" link beside the
   * Continue Reading heading). Optional — the link only renders when wired.
   */
  onOpenShelf?: () => void;
}

/**
 * The "discovery" rails rendered above the bookshelf grid (weread-style):
 * Continue Reading, personal shelf shortcuts, then Recommended (featured +
 * latest uploads). Purely derived from the already-loaded library — no extra
 * fetch. Sections stay mounted when empty and show a short hint instead of
 * collapsing (so the homepage keeps its designed module layout).
 *
 * Rendered only when the shelf is in its default state (no search / collection /
 * group filter); the page gates that so search and filters take over the view.
 */
const DiscoveryHeader: React.FC<DiscoveryHeaderProps> = ({
  libraryBooks,
  onOpenBook,
  onShowDetails,
  onSelectCollection,
  onSelectTag,
  followedNames,
  onToggleFollow,
  onOpenShelf,
}) => {
  const _ = useTranslation();

  const activeBooks = useMemo(() => libraryBooks.filter((book) => !book.deletedAt), [libraryBooks]);
  // 书库 (admin catalog) discovery rails exclude the user's OWN imported books —
  // those are private and live in 书架 (我的书架), not the catalog browse. The
  // personal-booklist (tag) chips below still derive from `activeBooks`, so a
  // booklist the user made can include imports.
  const catalogBooks = useMemo(
    () => activeBooks.filter((book) => !book.isUserImported),
    [activeBooks],
  );
  // Single source of truth for the recommendation rails: cross-rail de-duped
  // (Continue Reading > Featured > Recently Added) so a book renders in exactly
  // one rail, and `renderedHashes` is the exact set shown above the grid.
  const rails = useMemo(() => deriveDiscoveryRails(catalogBooks), [catalogBooks]);
  const continueReading = rails.continueReading;
  const latestUploaded = rails.latestUploaded;
  const featuredGroups = rails.featuredGroups;
  const collections = useMemo(() => deriveCollections(activeBooks), [activeBooks]);
  // Personal booklists derived from `book.tags` (M:N). Only shown when the page
  // wires `onSelectTag` and the user has at least one tagged book.
  const tags = useMemo(() => deriveTags(activeBooks), [activeBooks]);
  const canSelectTag = !!onSelectTag;

  // The "收藏的书单" rail = followed collection names ∩ collections that still
  // exist in the user's library. A followed collection whose books are all gone
  // (admin deleted / unshared) simply drops off — it never renders a dead chip.
  const followedCollections = useMemo(
    () =>
      followedNames ? collections.filter((collection) => followedNames.has(collection.name)) : [],
    [collections, followedNames],
  );
  const canFollow = !!followedNames && !!onToggleFollow;
  // Discovery sections stay mounted even when empty (product requirement): the
  // homepage must still read as the designed module layout — Continue Reading,
  // booklists, collections, Recommended — with an empty hint instead of
  // collapsing the whole block into a blank gap under the hero.
  // Continue Reading also hosts the "我的书架" entry, so it renders whenever
  // there are in-progress books OR the shelf link is wired.
  const showContinueReading = continueReading.length > 0 || !!onOpenShelf;
  const showTagRail = canSelectTag;
  const showFollowedRail = canFollow;

  // "我的书架" entry beside the Continue Reading heading (weread-style): a text
  // link that switches to the dedicated shelf view (?shelf=1). e-ink-safe — it's
  // a labelled text button with an underline + chevron, not colour alone.
  const shelfLink = onOpenShelf ? (
    <button
      type='button'
      onClick={onOpenShelf}
      className={clsx(
        'group/shelf flex items-center gap-0.5',
        // Accent-coloured link (weread-style blue) for clear hierarchy; e-ink has
        // no colour so it falls back to base-content and leans on the underline +
        // chevron, which read on monochrome.
        'text-primary eink:text-base-content hover:text-primary/80 text-sm font-semibold',
        'focus-visible:ring-base-content/15 rounded focus-visible:outline-none focus-visible:ring-2',
      )}
    >
      <span className='underline-offset-4 group-hover/shelf:underline'>{_('My Shelf')}</span>
      <PiCaretRight aria-hidden className='h-3.5 w-3.5' />
    </button>
  ) : null;

  return (
    <div className='discovery-header mx-auto flex w-full max-w-[1180px] flex-col gap-10 px-4 pb-10 pt-8 sm:gap-12 sm:px-6 sm:pb-12 sm:pt-10'>
      {showContinueReading && (
        <Section title={_('Continue Reading')} action={shelfLink}>
          {continueReading.length > 0 ? (
            <CoverGrid>
              {continueReading.map((book) => (
                <CompactBookCard
                  key={book.hash}
                  book={book}
                  onOpenBook={onOpenBook}
                  progressLabel={formatProgress(book)}
                />
              ))}
            </CoverGrid>
          ) : (
            <EmptyHint>
              {_('No books in progress yet. Open a book to start reading.')}
            </EmptyHint>
          )}
        </Section>
      )}

      {/* "我的书单": the user's personal booklists (M:N `book.tags`). Pinned near
          the top so their own organisation is one tap away; distinguished from
          admin collections by a bookmark glyph. Each chip filters the shelf to
          that tag (?tag=). Only rendered when the page wires `onSelectTag`. */}
      {showTagRail && onSelectTag && (
        <Section title={_('My Booklists')}>
          {tags.length > 0 ? (
            <ShelfChipRow>
              {tags.map((tag) => (
                <TagChip key={tag.name} tag={tag} onSelect={onSelectTag} t={_} />
              ))}
            </ShelfChipRow>
          ) : (
            <EmptyHint>{_('No booklists yet. Tag books to organise them here.')}</EmptyHint>
          )}
        </Section>
      )}

      {/* "收藏的书单": followed collection names ∩ collections still in the
          library. Stale follows (books gone) drop off the chip row; the section
          itself stays so the module layout is stable when nothing is followed. */}
      {showFollowedRail && (
        <Section title={_('Followed Collections')}>
          {followedCollections.length > 0 ? (
            <ShelfChipRow>
              {followedCollections.map((collection) => (
                <CollectionChip
                  key={collection.name}
                  collection={collection}
                  followed
                  canFollow={canFollow}
                  onSelect={onSelectCollection}
                  onToggleFollow={onToggleFollow}
                  t={_}
                />
              ))}
            </ShelfChipRow>
          ) : (
            <EmptyHint>
              {_('No followed collections yet. Star a collection to pin it here.')}
            </EmptyHint>
          )}
        </Section>
      )}

      <Section title={_('Browse by Collection')}>
        {collections.length > 0 ? (
          <ShelfChipRow>
            {collections.map((collection) => (
              <CollectionChip
                key={collection.name}
                collection={collection}
                followed={!!followedNames?.has(collection.name)}
                canFollow={canFollow}
                onSelect={onSelectCollection}
                onToggleFollow={onToggleFollow}
                t={_}
              />
            ))}
          </ShelfChipRow>
        ) : (
          <EmptyHint>
            {_('No collections yet. They appear once library books are filed into them.')}
          </EmptyHint>
        )}
      </Section>

      <Section
        title={_('Recommended')}
        description={_('Hand-picked by editors and freshly added titles')}
      >
          {/* Featured collections are spotlighted as their own cover row only
              when big enough (>= FEATURED_RAIL_MIN_BOOKS); the rail derivation
              (deriveDiscoveryRails) already dropped smaller ones, which stay
              reachable via their "Browse by Collection" chip instead of a
              near-empty rail. Each book here renders once (cross-rail de-duped). */}
          {featuredGroups.map(([collectionName, books]) => (
            <SubRail key={collectionName || '__featured__'} title={collectionName || _('Featured')}>
              <CoverGrid>
                {books.map((book) => (
                  <LargeBookCard
                    key={book.hash}
                    book={book}
                    onOpenBook={onOpenBook}
                    onShowDetails={onShowDetails}
                  />
                ))}
              </CoverGrid>
            </SubRail>
          ))}
          <SubRail title={_('Recently Added')}>
            {latestUploaded.length > 0 ? (
              <CoverGrid>
                {latestUploaded.map((book) => (
                  <LargeBookCard
                    key={book.hash}
                    book={book}
                    onOpenBook={onOpenBook}
                    onShowDetails={onShowDetails}
                  />
                ))}
              </CoverGrid>
            ) : (
              <EmptyHint>
                {_('No new titles yet. Check back when the library adds books.')}
              </EmptyHint>
            )}
          </SubRail>
        </Section>
    </div>
  );
};

const formatProgress = (book: Book): string | null => {
  const pct = getProgressPercentage(book);
  if (pct === null) return null;
  return `${pct}%`;
};

interface SectionProps {
  title: string;
  description?: string;
  /**
   * Optional trailing action rendered at the end of the heading row (e.g. the
   * "我的书架" link). Sits opposite the title; RTL-safe via flex + `justify-between`.
   */
  action?: React.ReactNode;
  children: React.ReactNode;
}

const Section: React.FC<SectionProps> = ({ title, description, action, children }) => (
  <section className='flex flex-col gap-4'>
    <div className='flex items-start justify-between gap-3'>
      <div className='flex min-w-0 flex-col gap-1'>
        <h2 className='text-bold-in-eink text-base-content text-xl font-bold leading-tight'>
          {title}
        </h2>
        {description && (
          <p className='text-base-content/60 text-sm leading-relaxed'>{description}</p>
        )}
      </div>
      {action && <div className='shrink-0 self-center'>{action}</div>}
    </div>
    {children}
  </section>
);

const SubRail: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className='flex flex-col gap-3'>
    <h3 className='text-base-content/65 text-sm font-medium'>{title}</h3>
    {children}
  </div>
);

/** Shared empty-state copy under a discovery section / sub-rail heading. */
const EmptyHint: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className='text-base-content/55 text-sm leading-relaxed'>{children}</p>
);

const ShelfChipRow: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0'>
    {children}
  </div>
);

interface CollectionChipProps {
  collection: CollectionSummary;
  /** Whether the current user follows this collection (drives the star fill). */
  followed: boolean;
  /** Whether the follow toggle is wired (hidden when the page didn't pass it). */
  canFollow: boolean;
  onSelect: (collectionName: string) => void;
  onToggleFollow?: (collectionName: string) => void;
  t: (key: string) => string;
}

/**
 * A single collection pill: the main body filters the shelf to that collection;
 * the trailing star toggles a follow. Nesting `<button>`s is invalid HTML, so
 * the body and the star are siblings inside a non-interactive container (the
 * container only carries the shared hover/group styling). The follow star uses
 * a filled-vs-outline glyph — not colour alone — so its state reads on e-ink.
 * An admin-featured collection keeps a leading filled star as a *static* badge,
 * visually separated from the interactive follow toggle at the trailing edge.
 */
const CollectionChip: React.FC<CollectionChipProps> = ({
  collection,
  followed,
  canFollow,
  onSelect,
  onToggleFollow,
  t,
}) => (
  <div
    className={clsx(
      'eink-bordered group flex items-center gap-2',
      'border-base-200/80 bg-base-100/85 min-h-9 shrink-0 rounded-full border py-1.5 pe-1.5 ps-3.5',
      'not-eink:shadow-[0_1px_5px_rgba(0,0,0,0.04)] transition-colors duration-150',
      'focus-within:ring-base-content/15 hover:border-base-300 hover:bg-base-200/60 focus-within:ring-2',
    )}
  >
    <button
      type='button'
      onClick={() => onSelect(collection.name)}
      className={clsx(
        'flex items-center gap-2 text-start',
        'text-base-content text-sm font-medium',
        'focus-visible:outline-none',
      )}
    >
      {/* Featured collections carry a static leading star (not colour alone) so
          admin-curated lists stand out on monochrome e-ink too. */}
      {collection.isFeatured && (
        <PiStarFill
          aria-label={t('Featured')}
          className='text-primary eink:text-base-content h-3.5 w-3.5 shrink-0'
        />
      )}
      <span className='line-clamp-1'>{collection.name}</span>
      <span
        className={clsx(
          'flex min-w-5 items-center justify-center rounded-full px-1.5',
          'bg-base-200 text-base-content/70 text-xs',
          'transition-colors duration-150',
          'group-hover:bg-base-content group-hover:text-base-100',
        )}
      >
        {collection.count}
      </span>
    </button>
    {canFollow && (
      <button
        type='button'
        aria-pressed={followed}
        aria-label={followed ? t('Unfollow Collection') : t('Follow Collection')}
        title={followed ? t('Unfollow Collection') : t('Follow Collection')}
        onClick={(e) => {
          // Don't let the follow toggle trip the chip's shelf-filter button.
          e.stopPropagation();
          onToggleFollow?.(collection.name);
        }}
        className={clsx(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
          'transition-colors duration-150',
          'hover:bg-base-200 focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
        )}
      >
        {followed ? (
          <PiStarFill aria-hidden className='text-primary eink:text-base-content h-4 w-4' />
        ) : (
          <PiStar aria-hidden className='text-base-content/45 h-4 w-4' />
        )}
      </button>
    )}
  </div>
);

interface TagChipProps {
  tag: TagSummary;
  onSelect: (tagName: string) => void;
  t: (key: string) => string;
}

/**
 * A single personal-booklist pill. Filters the shelf to that tag (?tag=). A
 * leading bookmark glyph (not colour alone) distinguishes personal booklists
 * from admin collections so the two rails read apart on monochrome e-ink too.
 * Unlike CollectionChip there is no follow toggle — personal booklists are the
 * user's own, so the whole chip is a single filter button.
 */
const TagChip: React.FC<TagChipProps> = ({ tag, onSelect, t }) => (
  <button
    type='button'
    onClick={() => onSelect(tag.name)}
    aria-label={t('Filter by booklist')}
    className={clsx(
      'eink-bordered group flex items-center gap-2',
      'border-base-200/80 bg-base-100/85 min-h-9 shrink-0 rounded-full border py-1.5 pe-3.5 ps-3.5',
      'text-base-content text-sm font-medium',
      'not-eink:shadow-[0_1px_5px_rgba(0,0,0,0.04)] transition-colors duration-150',
      'hover:border-base-300 hover:bg-base-200/60',
      'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
    )}
  >
    <LuBookmark aria-hidden className='text-base-content/55 h-3.5 w-3.5 shrink-0' />
    <span className='line-clamp-1'>{tag.name}</span>
    <span
      className={clsx(
        'flex min-w-5 items-center justify-center rounded-full px-1.5',
        'bg-base-200 text-base-content/70 text-xs',
        'transition-colors duration-150',
        'group-hover:bg-base-content group-hover:text-base-100',
      )}
    >
      {tag.count}
    </span>
  </button>
);

/**
 * Auto-fit cover grid for the recommended / recently-added shelves, LEFT-ALIGNED
 * (grid default justify-start, NOT justify-center) inside the centered content
 * column. Covers pack from the left and wrap; the page's symmetric margins come
 * from the centered max-w column, not from centering the covers themselves. Same
 * ~120px scale as the bookshelf grid for one consistent rhythm (weread-style).
 * RTL-safe; e-ink gets the same grid.
 */
const CoverGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='grid grid-cols-[repeat(auto-fit,minmax(8.5rem,10.5rem))] gap-x-5 gap-y-7'>
    {children}
  </div>
);

interface CompactBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  progressLabel: string | null;
}

const CompactBookCard: React.FC<CompactBookCardProps> = ({ book, onOpenBook, progressLabel }) => {
  const _ = useTranslation();
  const pct = getProgressPercentage(book);
  const displayAuthor = book.author || book.metadata?.author;
  return (
    // Vertical book-sized cover card — same scale + card surface as the
    // Recommended covers (LargeBookCard), so "Continue Reading" sits in the same
    // visual rhythm (cover, then title + author below) rather than as a wide
    // horizontal card. A slim progress line under the author keeps the
    // in-progress signal without dominating. Card size comes from CoverGrid.
    <div
      className={clsx(
        'flex w-full flex-col',
        'eink-bordered border-base-200/70 bg-base-100/75 rounded-xl border p-2.5',
        'not-eink:shadow-sm not-eink:hover:shadow-md transition-shadow duration-150',
      )}
    >
      <button
        type='button'
        onClick={() => onOpenBook(book)}
        aria-label={book.title}
        className={clsx(
          'bookitem-main relative aspect-[28/41] w-full overflow-hidden rounded-lg',
          'not-eink:shadow not-eink:hover:shadow-lg',
          'transition-shadow duration-150',
          'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
        )}
      >
        <BookCover
          book={book}
          mode='grid'
          coverFit='crop'
          imageClassName='rounded-lg not-eink:shadow'
        />
      </button>
      <span className='text-base-content mt-2.5 line-clamp-2 min-h-10 text-sm font-medium leading-snug'>
        {book.title}
      </span>
      <span className='text-base-content/55 mt-0.5 line-clamp-1 text-xs leading-tight'>
        {displayAuthor ? formatAuthors(displayAuthor, book.primaryLanguage) : _('Anonymous')}
      </span>
      {pct !== null && (
        <span className='mt-1.5 flex items-center gap-1.5'>
          <span className='bg-base-200 h-1 flex-1 overflow-hidden rounded-full' aria-hidden>
            <span
              className='bg-primary eink:bg-base-content block h-full rounded-full'
              style={{ inlineSize: `${pct}%` }}
            />
          </span>
          <span
            className='text-primary eink:text-base-content shrink-0 text-[0.65rem] font-medium tabular-nums'
            aria-label={progressLabel ?? `${pct}%`}
          >
            {progressLabel ?? `${pct}%`}
          </span>
        </span>
      )}
    </div>
  );
};

interface LargeBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  onShowDetails: (book: Book) => void;
}

const LargeBookCard: React.FC<LargeBookCardProps> = ({ book, onOpenBook, onShowDetails }) => {
  const _ = useTranslation();
  const displayAuthor = book.author || book.metadata?.author;
  return (
    // Fills its auto-fit grid column so covers stay at one consistent scale across
    // the page (weread-style), centered as a group when the shelf is half-full.
    <div
      className={clsx(
        'flex w-full flex-col',
        // Light "floating card" surface (weread-style) so each book lifts off the
        // page — soft white fill + hairline + small shadow + rounded. e-ink swaps
        // to its own 1px border via eink-bordered. The cover keeps its normal
        // book size; the card just frames it.
        'eink-bordered border-base-200/70 bg-base-100/75 rounded-xl border p-2.5',
        'not-eink:shadow-sm not-eink:hover:shadow-md transition-shadow duration-150',
      )}
    >
      <button
        type='button'
        onClick={() => onOpenBook(book)}
        onContextMenu={(e) => {
          e.preventDefault();
          onShowDetails(book);
        }}
        aria-label={book.title}
        className={clsx(
          'bookitem-main relative aspect-[28/41] w-full overflow-hidden rounded-lg',
          // Colored themes get a soft shadow + a gentle hover lift for a tactile
          // shelf feel; e-ink no-ops the transform/shadow and keeps its 1px border.
          'not-eink:shadow not-eink:hover:shadow-lg',
          'transition-shadow duration-150',
          'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
        )}
      >
        <BookCover
          book={book}
          mode='grid'
          coverFit='crop'
          imageClassName='rounded-lg not-eink:shadow'
        />
      </button>
      {/* Title caps at two lines so a long name never crowds the airy grid into a
        ragged 3–4 line block; author sits just under it. */}
      <span className='text-base-content mt-2.5 line-clamp-2 min-h-10 text-sm font-medium leading-snug'>
        {book.title}
      </span>
      <span className='text-base-content/55 mt-0.5 line-clamp-1 text-xs leading-tight'>
        {displayAuthor ? formatAuthors(displayAuthor, book.primaryLanguage) : _('Anonymous')}
      </span>
    </div>
  );
};

export default DiscoveryHeader;
