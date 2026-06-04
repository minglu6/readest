import clsx from 'clsx';
import * as React from 'react';
import { useMemo } from 'react';
import { PiStar, PiStarFill } from 'react-icons/pi';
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
}

/**
 * The "discovery" rails rendered above the bookshelf grid (weread-style):
 * Continue Reading, Recommended (featured + latest uploads), and Browse by
 * Collection. Purely derived from the already-loaded library — no extra fetch.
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
  const hasAnything =
    continueReading.length > 0 ||
    hasRecommended ||
    collections.length > 0 ||
    followedCollections.length > 0 ||
    showTagRail;

  if (!hasAnything) return null;

  return (
    <div className='discovery-header flex flex-col gap-10 px-4 pb-6 pt-4 sm:gap-12 sm:px-6 sm:pb-8 sm:pt-6'>
      {continueReading.length > 0 && (
        <Section title={_('Continue Reading')}>
          <CardGrid>
            {continueReading.map((book) => (
              <CompactBookCard
                key={book.hash}
                book={book}
                onOpenBook={onOpenBook}
                progressLabel={formatProgress(book)}
              />
            ))}
          </CardGrid>
        </Section>
      )}

      {hasRecommended && (
        <Section
          title={_('Recommended')}
          description={_('Hand-picked by editors and freshly added titles')}
        >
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

      {/* "我的书单": the user's personal booklists (M:N `book.tags`). Pinned near
          the top so their own organisation is one tap away; distinguished from
          admin collections by a bookmark glyph. Each chip filters the shelf to
          that tag (?tag=). Only rendered when the page wires `onSelectTag`. */}
      {showTagRail && onSelectTag && (
        <Section title={_('My Booklists')}>
          <div className='flex flex-wrap gap-2'>
            {tags.map((tag) => (
              <TagChip key={tag.name} tag={tag} onSelect={onSelectTag} t={_} />
            ))}
          </div>
        </Section>
      )}

      {/* "收藏的书单": the user's followed collections that still exist in their
          library (deleted/unshared ones are filtered out upstream). Pinned above
          the full browse list so favourites are one tap away. */}
      {followedCollections.length > 0 && (
        <Section title={_('Followed Collections')}>
          <div className='flex flex-wrap gap-2'>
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
          </div>
        </Section>
      )}

      {collections.length > 0 && (
        <Section title={_('Browse by Collection')}>
          <div className='flex flex-wrap gap-2'>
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
          </div>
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
  children: React.ReactNode;
}

const Section: React.FC<SectionProps> = ({ title, description, children }) => (
  <section className='flex flex-col gap-4'>
    <div className='flex flex-col gap-1'>
      <h2 className='text-bold-in-eink text-base-content flex items-center gap-2.5 text-[1.35rem] font-bold leading-tight tracking-tight'>
        {/* Small accent bar gives the section title presence and a controlled
            dab of the brand colour; e-ink drops the colour band (bold text +
            border conventions carry hierarchy there instead). */}
        <span aria-hidden className='bg-primary not-eink:block hidden h-5 w-1 rounded-full' />
        {title}
      </h2>
      {description && <p className='text-base-content/60 text-sm leading-relaxed'>{description}</p>}
    </div>
    {children}
  </section>
);

const SubRail: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className='flex flex-col gap-4'>
    <h3 className='text-base-content/75 text-sm font-semibold'>{title}</h3>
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
      'border-base-200 bg-base-100 rounded-full border py-1.5 pe-1.5 ps-3.5',
      'not-eink:shadow-sm transition-colors duration-150',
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
      'border-base-200 bg-base-100 rounded-full border py-1.5 pe-3.5 ps-3.5',
      'text-base-content text-sm font-medium',
      'not-eink:shadow-sm transition-colors duration-150',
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
 * Spacious few-column cover grid for the recommended / recently-added rails
 * (weread-style). A responsive 2→3→4→5 column track keeps covers large and
 * breathing (~230px cells / ~150–180px covers inside the centred ~1280 column)
 * rather than the old dense auto-fill of tiny ~104px tiles. Generous logical
 * gaps (taller rows than columns) give the airy, uncluttered feel the design
 * calls for; we'd rather leave trailing cells empty on a short rail than crowd
 * the covers. Gaps are RTL-safe; e-ink gets the same grid (no special-casing).
 */
const CoverGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5'>
    {children}
  </div>
);

/**
 * Responsive grid for the Continue Reading info cards (weread-style). Up to four
 * moderate columns (2 → 3 → 4) so each card is about a quarter of the content
 * width — never stretched edge-to-edge. With only a few books the last cells
 * stay empty rather than ballooning the cards, matching the reference layout.
 */
const CardGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='grid grid-cols-2 gap-5 lg:grid-cols-3 xl:grid-cols-4'>{children}</div>
);

interface CompactBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  progressLabel: string | null;
}

const CompactBookCard: React.FC<CompactBookCardProps> = ({ book, onOpenBook, progressLabel }) => {
  const pct = getProgressPercentage(book);
  return (
    <button
      type='button'
      onClick={() => onOpenBook(book)}
      aria-label={book.title}
      className={clsx(
        // Roomy weread-style info card: a cover with some heft hugging the start,
        // title + author next to it, generous padding for an airy feel and no
        // edge-to-edge stretch. The bottom padding leaves room for the hairline
        // progress bar.
        'group relative flex w-full items-start gap-4 overflow-hidden',
        'eink-bordered border-base-200 bg-base-100 rounded-2xl border p-5 pb-6',
        'not-eink:shadow-sm not-eink:hover:shadow-md hover:bg-base-200/60',
        'transition-all duration-150',
        'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
      )}
    >
      <div className='bookitem-main not-eink:shadow-sm relative aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-md'>
        <BookCover book={book} mode='grid' coverFit='crop' imageClassName='rounded-md' />
      </div>
      <div className='flex min-w-0 flex-1 flex-col items-start gap-1'>
        <span className='text-base-content line-clamp-2 text-start text-sm font-semibold leading-snug'>
          {book.title}
        </span>
        {/* Author packs directly under the title (no progress label floated to the
            far edge — the hairline bar at the card bottom carries progress instead,
            so short titles don't read as a stretched "dumbbell"). */}
        {book.author && (
          <span className='text-base-content/55 line-clamp-1 text-start text-xs leading-tight'>
            {formatAuthors(book.author, book.primaryLanguage)}
          </span>
        )}
      </div>
      {/* Hairline progress bar pinned to the card's bottom edge — weread-soft, no
          long bar bisecting the card. Keeps the progressbar role + aria so screen
          readers and e-ink (eink-bordered + width fill) still convey progress. */}
      {pct !== null && (
        <span
          className='absolute inset-x-0 bottom-0'
          role='progressbar'
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={progressLabel ?? `${pct}%`}
        >
          <span
            aria-hidden
            className='bg-base-content/10 eink-bordered relative block h-0.5 w-full overflow-hidden'
          >
            <span
              aria-hidden
              className='bg-primary absolute inset-y-0 start-0'
              style={{ width: `${pct}%` }}
            />
          </span>
        </span>
      )}
    </button>
  );
};

interface LargeBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  onShowDetails: (book: Book) => void;
}

const LargeBookCard: React.FC<LargeBookCardProps> = ({ book, onOpenBook, onShowDetails }) => (
  // Fills its grid cell; the CoverGrid's few-column track lets the cover grow to
  // a comfortable, generous weread scale (~150–180px) as columns tile the width.
  <div className='flex w-full flex-col'>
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
        'not-eink:shadow not-eink:hover:-translate-y-0.5 not-eink:hover:shadow-lg',
        'transition-all duration-200 ease-out',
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
    <span className='text-base-content mt-2.5 line-clamp-2 text-sm font-medium leading-snug'>
      {book.title}
    </span>
    {book.author && (
      <span className='text-base-content/55 mt-0.5 line-clamp-1 text-xs leading-tight'>
        {formatAuthors(book.author, book.primaryLanguage)}
      </span>
    )}
  </div>
);

export default DiscoveryHeader;
