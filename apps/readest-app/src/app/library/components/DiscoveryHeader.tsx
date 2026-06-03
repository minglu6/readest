import clsx from 'clsx';
import * as React from 'react';
import { useMemo } from 'react';
import { PiStarFill } from 'react-icons/pi';

import { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { formatAuthors } from '@/utils/book';
import BookCover from '@/components/BookCover';
import {
  deriveCollections,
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
}) => {
  const _ = useTranslation();

  const activeBooks = useMemo(() => libraryBooks.filter((book) => !book.deletedAt), [libraryBooks]);
  const continueReading = useMemo(() => getContinueReadingBooks(activeBooks), [activeBooks]);
  const featured = useMemo(() => getFeaturedBooks(activeBooks), [activeBooks]);
  const latestUploaded = useMemo(() => getLatestUploadedBooks(activeBooks), [activeBooks]);
  const collections = useMemo(() => deriveCollections(activeBooks), [activeBooks]);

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
  const hasAnything = continueReading.length > 0 || hasRecommended || collections.length > 0;

  if (!hasAnything) return null;

  return (
    <div className='discovery-header flex flex-col gap-6 px-4 pb-4 pt-3 sm:gap-7 sm:px-6 sm:pt-4'>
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

      {collections.length > 0 && (
        <Section title={_('Browse by Collection')}>
          <div className='flex flex-wrap gap-2'>
            {collections.map((collection) => (
              <button
                key={collection.name}
                type='button'
                onClick={() => onSelectCollection(collection.name)}
                className={clsx(
                  'eink-bordered group flex items-center gap-2',
                  'border-base-200 bg-base-100 rounded-full border px-3.5 py-1.5',
                  'text-base-content text-sm font-medium',
                  'not-eink:shadow-sm transition-colors duration-150',
                  'hover:border-base-300 hover:bg-base-200/60',
                  'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
                )}
              >
                {/* Featured collections carry a star icon (not color alone) so
                    admin-curated lists stand out on monochrome e-ink too. */}
                {collection.isFeatured && (
                  <PiStarFill
                    aria-label={_('Featured')}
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
  <section className='flex flex-col gap-3'>
    <div className='flex flex-col gap-1'>
      <h2 className='text-bold-in-eink text-base-content flex items-center gap-2.5 text-xl font-bold tracking-tight'>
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
  <div className='flex flex-col gap-2'>
    <h3 className='text-base-content/75 text-sm font-semibold'>{title}</h3>
    {children}
  </div>
);

/**
 * Fill-width cover grid for the recommended / recently-added rails. Auto-fill
 * columns at the compact ~104px cover width tile across the whole content width
 * and wrap as needed, so a rail with few books still left-aligns into a tidy
 * grid (no trailing scroll "peek" void on wide screens) and a rail with many
 * books fills every column before wrapping. Logical gaps stay RTL-safe; e-ink
 * gets the same grid (no horizontal scroll to begin with), so no special-casing.
 */
const CoverGrid: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className='grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-4 gap-y-5'>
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
  <div className='grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4'>{children}</div>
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
        // Moderate weread-style info card: small cover hugging the start, title +
        // author packed right next to it, no edge-to-edge stretch. The bottom
        // padding leaves room for the hairline progress bar.
        'group relative flex w-full items-start gap-3 overflow-hidden',
        'eink-bordered border-base-200 bg-base-100 rounded-2xl border p-4 pb-5',
        'not-eink:shadow-sm not-eink:hover:shadow-md hover:bg-base-200/60',
        'transition-all duration-150',
        'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
      )}
    >
      <div className='bookitem-main not-eink:shadow-sm relative aspect-[3/4] w-16 shrink-0 overflow-hidden rounded-md'>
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
  // Fills its grid cell; the CoverGrid's minmax(6.5rem,1fr) keeps the cover at
  // the compact weread scale (~104px+) while letting columns tile the full width.
  <div className='flex w-full flex-col gap-1.5'>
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
    <span className='text-base-content line-clamp-2 text-xs font-semibold leading-snug sm:text-sm'>
      {book.title}
    </span>
    {book.author && (
      <span className='text-base-content/55 -mt-0.5 line-clamp-1 text-[11px] leading-tight'>
        {formatAuthors(book.author, book.primaryLanguage)}
      </span>
    )}
  </div>
);

export default DiscoveryHeader;
