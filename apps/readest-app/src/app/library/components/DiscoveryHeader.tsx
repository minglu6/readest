import clsx from 'clsx';
import * as React from 'react';
import { useMemo } from 'react';

import { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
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
    <div className='discovery-header flex flex-col gap-6 px-4 pb-2 pt-2 sm:px-6'>
      {continueReading.length > 0 && (
        <Section title={_('Continue Reading')}>
          <HorizontalRail>
            {continueReading.map((book) => (
              <CompactBookCard
                key={book.hash}
                book={book}
                onOpenBook={onOpenBook}
                progressLabel={formatProgress(book)}
              />
            ))}
          </HorizontalRail>
        </Section>
      )}

      {hasRecommended && (
        <Section
          title={_('Recommended')}
          description={_('Hand-picked by editors and freshly added titles')}
        >
          {featuredGroups.map(([collectionName, books]) => (
            <SubRail key={collectionName || '__featured__'} title={collectionName || _('Featured')}>
              <HorizontalRail>
                {books.map((book) => (
                  <LargeBookCard
                    key={book.hash}
                    book={book}
                    onOpenBook={onOpenBook}
                    onShowDetails={onShowDetails}
                  />
                ))}
              </HorizontalRail>
            </SubRail>
          ))}
          {latestUploaded.length > 0 && (
            <SubRail title={_('Recently Added')}>
              <HorizontalRail>
                {latestUploaded.map((book) => (
                  <LargeBookCard
                    key={book.hash}
                    book={book}
                    onOpenBook={onOpenBook}
                    onShowDetails={onShowDetails}
                  />
                ))}
              </HorizontalRail>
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
                  'border-base-200 bg-base-100 rounded-full border px-3 py-1.5',
                  'text-base-content text-sm font-medium',
                  'transition-colors duration-150',
                  'hover:border-base-300 hover:bg-base-200/60',
                  'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
                )}
              >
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
    <div className='flex flex-col gap-0.5'>
      <h2 className='text-lg font-semibold tracking-tight'>{title}</h2>
      {description && <p className='text-base-content/70 text-sm'>{description}</p>}
    </div>
    {children}
  </section>
);

const SubRail: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className='flex flex-col gap-2'>
    <h3 className='text-base-content/80 text-sm font-medium'>{title}</h3>
    {children}
  </div>
);

/**
 * Horizontal scrolling rail. On e-ink (no smooth scroll, no hover scrollbars)
 * the content wraps instead so every card stays reachable.
 */
const HorizontalRail: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div
    className={clsx('flex gap-3 pb-1', 'eink:flex-wrap eink:overflow-x-visible overflow-x-auto')}
  >
    {children}
  </div>
);

interface CompactBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  progressLabel: string | null;
}

const CompactBookCard: React.FC<CompactBookCardProps> = ({ book, onOpenBook, progressLabel }) => (
  <button
    type='button'
    onClick={() => onOpenBook(book)}
    aria-label={book.title}
    className={clsx(
      'group flex w-36 shrink-0 items-center gap-3',
      'eink-bordered border-base-200 bg-base-100 rounded-lg border p-2',
      'hover:bg-base-200/60 transition-colors duration-150',
      'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
    )}
  >
    <div className='bookitem-main relative aspect-[28/41] w-10 shrink-0 overflow-hidden rounded'>
      <BookCover book={book} mode='grid' coverFit='crop' imageClassName='rounded' />
    </div>
    <div className='flex min-w-0 flex-1 flex-col items-start gap-0.5'>
      <span className='text-base-content line-clamp-2 text-start text-xs font-medium'>
        {book.title}
      </span>
      {progressLabel && (
        <span className='text-base-content/70 text-xs' role='status' aria-label={progressLabel}>
          {progressLabel}
        </span>
      )}
    </div>
  </button>
);

interface LargeBookCardProps {
  book: Book;
  onOpenBook: (book: Book) => void;
  onShowDetails: (book: Book) => void;
}

const LargeBookCard: React.FC<LargeBookCardProps> = ({ book, onOpenBook, onShowDetails }) => (
  <div className='flex w-24 shrink-0 flex-col gap-1.5 sm:w-28'>
    <button
      type='button'
      onClick={() => onOpenBook(book)}
      onContextMenu={(e) => {
        e.preventDefault();
        onShowDetails(book);
      }}
      aria-label={book.title}
      className={clsx(
        'bookitem-main relative aspect-[28/41] w-full overflow-hidden rounded shadow-md',
        'transition-colors duration-150',
        'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
      )}
    >
      <BookCover book={book} mode='grid' coverFit='crop' imageClassName='rounded shadow-md' />
    </button>
    <span className='text-base-content line-clamp-2 text-xs font-medium'>{book.title}</span>
  </div>
);

export default DiscoveryHeader;
