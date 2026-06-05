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
  deriveTags,
  getContinueReadingBooks,
  getFeaturedBooks,
  getLatestUploadedBooks,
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
 * fetch.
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
  const continueReading = useMemo(() => getContinueReadingBooks(activeBooks), [activeBooks]);
  const featured = useMemo(() => getFeaturedBooks(activeBooks), [activeBooks]);
  const latestUploaded = useMemo(() => getLatestUploadedBooks(activeBooks), [activeBooks]);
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

  // Group featured books by their featured collection name so each curated
  // collection shows as its own small sub-rail; books without a featured
  // collection name fall back to a single "Featured" bucket.
  const featuredGroups = useMemo(() => {
    const groups = new Map<string, Book[]>();
    for (const book of featured) {
      const featuredNames = (book.collections ?? [])
        .filter((collection) => collection.isFeatured)
        .map((collection) => collection.name)
        .filter(Boolean);
      const keys = featuredNames.length > 0 ? featuredNames : [''];
      for (const key of keys) {
        const existing = groups.get(key);
        if (existing) {
          existing.push(book);
        } else {
          groups.set(key, [book]);
        }
      }
    }
    return Array.from(groups.entries());
  }, [featured]);

  const hasRecommended = featured.length > 0 || latestUploaded.length > 0;
  const showTagRail = canSelectTag && tags.length > 0;
  // The Continue Reading section also carries the "我的书架" entry, so it renders
  // whenever there are in-progress books OR the shelf link is wired — the shelf
  // entry must stay reachable even before the user has started any book.
  const showContinueReading = continueReading.length > 0 || !!onOpenShelf;
  const hasAnything =
    showContinueReading ||
    hasRecommended ||
    collections.length > 0 ||
    followedCollections.length > 0 ||
    showTagRail;

  if (!hasAnything) return null;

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
            <ContinueGrid>
              {continueReading.map((book) => (
                <CompactBookCard
                  key={book.hash}
                  book={book}
                  onOpenBook={onOpenBook}
                  progressLabel={formatProgress(book)}
                />
              ))}
            </ContinueGrid>
          ) : (
            <p className='text-base-content/55 text-sm leading-relaxed'>
              {_('No books in progress yet. Open a book to start reading.')}
            </p>
          )}
        </Section>
      )}

      {/* "我的书单": the user's personal booklists (M:N `book.tags`). Pinned near
          the top so their own organisation is one tap away; distinguished from
          admin collections by a bookmark glyph. Each chip filters the shelf to
          that tag (?tag=). Only rendered when the page wires `onSelectTag`. */}
      {showTagRail && onSelectTag && (
        <Section title={_('My Booklists')}>
          <ShelfChipRow>
            {tags.map((tag) => (
              <TagChip key={tag.name} tag={tag} onSelect={onSelectTag} t={_} />
            ))}
          </ShelfChipRow>
        </Section>
      )}

      {/* "收藏的书单": the user's followed collections that still exist in their
          library (deleted/unshared ones are filtered out upstream). Pinned above
          the full browse list so favourites are one tap away. */}
      {followedCollections.length > 0 && (
        <Section title={_('Followed Collections')}>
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
        </Section>
      )}

      {collections.length > 0 && (
        <Section title={_('Browse by Collection')}>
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
        </Section>
      )}

      {hasRecommended && (
        <Section
          title={_('Recommended')}
          description={_('Hand-picked by editors and freshly added titles')}
        >
          {/* Only spotlight a featured collection as its own cover row when it has
              enough books to fill one (>=3). A 1–2 book collection (e.g. 曹老师书单)
              just left a big empty right gutter AND duplicated its "Browse by
              Collection" chip, so it stays reachable via the chip instead of a
              near-empty rail. */}
          {featuredGroups
            .filter(([, books]) => books.length >= 3)
            .map(([collectionName, books]) => (
              <SubRail
                key={collectionName || '__featured__'}
                title={collectionName || _('Featured')}
              >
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
          {latestUploaded.length > 0 && (
            <SubRail title={_('Recently Added')}>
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
            </SubRail>
          )}
        </Section>
      )}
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

/**
 * Spacious grid for the Continue Reading horizontal cards (weread-style): wide
 * cards that pack a few per row with generous gaps, LEFT-ALIGNED inside the
 * centered column. `auto-fill` (not auto-fit) keeps each card a steady width and
 * leaves empty tracks on the right rather than stretching 2–3 cards across the
 * whole row. RTL-safe; e-ink gets the same grid.
 */
const ContinueGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='grid grid-cols-[repeat(auto-fill,minmax(16rem,20rem))] gap-4 sm:gap-5'>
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
    // Spacious horizontal "continue reading" card (weread-style): a normal-sized
    // cover on the left, title + author (+ a slim progress line) on the right,
    // with generous padding so the row breathes instead of feeling cramped. The
    // whole card is the click target; e-ink swaps to its own 1px border.
    <button
      type='button'
      onClick={() => onOpenBook(book)}
      aria-label={book.title}
      className={clsx(
        'eink-bordered group flex w-full items-center gap-4 rounded-2xl border p-4 text-start sm:gap-5 sm:p-5',
        'border-base-200/70 bg-base-100/85 not-eink:shadow-sm',
        'not-eink:hover:shadow-md transition-shadow duration-150',
        'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
      )}
    >
      <div className='bookitem-main not-eink:shadow relative aspect-[28/41] w-16 shrink-0 overflow-hidden rounded-md sm:w-[4.5rem]'>
        <BookCover
          book={book}
          mode='grid'
          coverFit='crop'
          imageClassName='rounded-md not-eink:shadow'
        />
      </div>
      <span className='flex min-w-0 flex-1 flex-col gap-1.5'>
        <span className='text-base-content line-clamp-2 text-[0.95rem] font-semibold leading-snug'>
          {book.title}
        </span>
        <span className='text-base-content/55 line-clamp-1 text-sm leading-tight'>
          {displayAuthor ? formatAuthors(displayAuthor, book.primaryLanguage) : _('Anonymous')}
        </span>
        {pct !== null && (
          <span className='mt-1 flex items-center gap-2'>
            <span className='bg-base-200 h-1 flex-1 overflow-hidden rounded-full' aria-hidden>
              <span
                className='bg-primary eink:bg-base-content block h-full rounded-full'
                style={{ inlineSize: `${pct}%` }}
              />
            </span>
            <span
              className='text-base-content/50 shrink-0 text-xs tabular-nums'
              aria-label={progressLabel ?? `${pct}%`}
            >
              {progressLabel ?? `${pct}%`}
            </span>
          </span>
        )}
      </span>
    </button>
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
