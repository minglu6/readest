import clsx from 'clsx';
import { MdCheckCircle, MdCheckCircleOutline } from 'react-icons/md';
import {
  LiaCloudUploadAltSolid,
  LiaCloudDownloadAltSolid,
  LiaInfoCircleSolid,
} from 'react-icons/lia';

import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useImportEnabled } from '@/hooks/useImportEnabled';
import { LibraryCoverFitType, LibraryViewModeType } from '@/types/settings';
import { navigateToLogin } from '@/utils/nav';
import { formatAuthors, formatDescription } from '@/utils/book';
import ReadingProgress from './ReadingProgress';
import BookCover from '@/components/BookCover';

interface BookItemProps {
  book: Book;
  mode: LibraryViewModeType;
  coverFit: LibraryCoverFitType;
  isSelectMode: boolean;
  bookSelected: boolean;
  transferProgress: number | null;
  handleBookUpload: (book: Book) => void;
  handleBookDownload: (book: Book, options?: { redownload?: boolean; queued?: boolean }) => void;
  showBookDetailsModal: (book: Book) => void;
}

const BookItem: React.FC<BookItemProps> = ({
  book,
  mode,
  coverFit,
  isSelectMode,
  bookSelected,
  transferProgress,
  handleBookUpload,
  handleBookDownload,
  showBookDetailsModal,
}) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { appService } = useEnv();
  const { settings } = useSettingsStore();
  const iconSize15 = useResponsiveSize(15);
  const importEnabled = useImportEnabled();

  // Reading progress is a "my shelf" affordance (weread-style): the dedicated
  // shelf view (?shelf=1) shows each book's progress, but the browse/书库 grid
  // (and its collection/tag/search filters) presents books as a clean catalog
  // with no personal progress — mirroring weread's 书城 (catalog) vs 书架
  // (reading shelf) split. `?shelf=1` is the same param the Bookshelf grid uses
  // to restrict to shelf books, so the two always agree on which view we're in.
  const isShelfView = searchParams?.get('shelf') === '1';
  const showProgress = isShelfView && (!!book.progress || !!book.readingStatus);

  // In the iSungrow readonly deployment a book that has been uploaded by
  // admin but not yet downloaded locally needs to read as "metadata-only
  // card, click to download". We desaturate the cover and badge it so
  // the difference is visible at a glance.
  const isNotDownloaded = !!book.uploadedAt && !book.downloadedAt;

  // Author shown under the title (weread-style). Fall back to the metadata author
  // (e.g. EPUB/PDF contributors, which can be a string[]) when the top-level
  // `book.author` is empty, so a book whose author only lives in metadata still
  // shows it instead of a cover-only card. Mirrors BookCover's fallback.
  const displayAuthor = book.author || book.metadata?.author;

  return (
    <div
      role='none'
      className={clsx(
        'book-item flex',
        mode === 'grid' && 'h-full w-full flex-col justify-end',
        mode === 'list' && 'h-28 flex-row gap-4 overflow-hidden',
        mode === 'list' ? 'library-list-item' : 'library-grid-item',
        appService?.hasContextMenu ? 'cursor-pointer' : '',
      )}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className={clsx(
          'bookitem-main relative flex aspect-[28/41] justify-center overflow-hidden rounded-lg',
          // Colored themes get a soft shadow for depth + a gentle hover lift
          // (grid only) so the shelf feels tactile; e-ink swaps the shadow for a
          // crisp 1px border (`.bookitem-main` already has an eink border rule
          // in globals.css), staying delineated and flat.
          coverFit === 'crop' && 'not-eink:shadow-md',
          mode === 'grid' &&
            'not-eink:transition-shadow not-eink:duration-150 not-eink:group-hover:shadow-lg w-full items-end',
          mode === 'list' && 'min-w-20 items-center',
          isNotDownloaded && 'opacity-70 grayscale',
        )}
      >
        <BookCover
          mode={mode}
          book={book}
          coverFit={coverFit}
          showSpine={false}
          imageClassName='rounded-lg not-eink:shadow-md'
        />
        {bookSelected && (
          <>
            <div className='absolute inset-0 bg-black opacity-30 transition-opacity duration-300'></div>
            {/* A 1px primary ring backs the checkmark so selection reads without
                relying on the dim overlay alone (color-independent on e-ink). */}
            <div className='border-primary pointer-events-none absolute inset-0 rounded-md border'></div>
          </>
        )}
        {isSelectMode && (
          <div className='absolute bottom-1 end-1'>
            {bookSelected ? (
              <MdCheckCircle className='fill-primary' />
            ) : (
              <MdCheckCircleOutline className='fill-gray-300 drop-shadow-sm' />
            )}
          </div>
        )}
        {isNotDownloaded && !isSelectMode && importEnabled && (
          <div
            className={clsx(
              'absolute end-1 top-1',
              'flex items-center gap-0.5 rounded-sm px-1 py-0.5',
              'bg-base-content/70 text-base-100',
              'text-[0.6em] font-medium uppercase tracking-wide',
              'pointer-events-none',
            )}
            aria-label={_('Not Downloaded')}
          >
            <LiaCloudDownloadAltSolid aria-hidden className='h-3 w-3' />
            <span>{_('Not Downloaded')}</span>
          </div>
        )}
      </div>
      <div
        className={clsx(
          'flex w-full flex-col p-0',
          mode === 'grid' && 'pt-2',
          mode === 'list' && 'gap-2 py-0',
        )}
      >
        <div className={clsx('min-w-0 flex-1', mode === 'list' && 'flex flex-col gap-2')}>
          <h4
            className={clsx(
              'overflow-hidden font-semibold',
              // Grid: 2-line clamp (weread-style) with a steady min-height so
              // cards keep a consistent baseline whether titles are 1 or 2 lines.
              mode === 'grid' && 'line-clamp-2 min-h-8 text-xs leading-tight',
              mode === 'list' && 'line-clamp-2 text-base',
            )}
          >
            {book.title}
          </h4>
          {mode === 'grid' && (
            <p className='text-neutral-content/80 mt-0.5 line-clamp-1 text-[0.65rem] leading-tight'>
              {displayAuthor ? formatAuthors(displayAuthor, book.primaryLanguage) : _('Anonymous')}
            </p>
          )}
          {mode === 'list' && (
            <p className='text-neutral-content line-clamp-1 text-sm'>
              {displayAuthor ? formatAuthors(displayAuthor, book.primaryLanguage) : _('Anonymous')}
            </p>
          )}
        </div>
        {mode === 'list' && (
          <h4 className='text-neutral-content line-clamp-1 text-sm'>
            {formatDescription(book.metadata?.description)}
          </h4>
        )}
        <div
          className={clsx('flex items-center', showProgress ? 'justify-between' : 'justify-end')}
          style={{
            height: `${iconSize15}px`,
            minHeight: `${iconSize15}px`,
          }}
        >
          {showProgress && <ReadingProgress book={book} />}
          <div className='flex items-center justify-center gap-x-2'>
            {!appService?.isMobile && (
              <button
                aria-label={_('Show Book Details')}
                className='show-detail-button -m-2 p-2 sm:opacity-0 sm:group-hover:opacity-100'
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  showBookDetailsModal(book);
                }}
              >
                <div className='pt-[2px] sm:pt-[1px]'>
                  <LiaInfoCircleSolid size={iconSize15} />
                </div>
              </button>
            )}
            {transferProgress !== null ? (
              transferProgress === 100 ? null : (
                <div
                  className='radial-progress'
                  style={
                    {
                      '--value': transferProgress,
                      '--size': `${iconSize15}px`,
                      '--thickness': '2px',
                    } as React.CSSProperties
                  }
                  role='progressbar'
                ></div>
              )
            ) : (
              // Both manual cloud icons (upload + download) are import-only. In
              // the iSungrow readonly deployment (`importEnabled === false`)
              // opening a book auto-downloads it on demand, so the manual
              // download icon is redundant; upload never applies since users
              // don't push their own books. The whole button stays out of the
              // DOM in readonly mode.
              importEnabled &&
              ((!book.uploadedAt && importEnabled) || (book.uploadedAt && !book.downloadedAt)) && (
                <button
                  aria-label={!book.uploadedAt ? _('Upload Book') : _('Download Book')}
                  className='show-cloud-button -m-2 p-2'
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    if (!user) {
                      navigateToLogin(router);
                      return;
                    }
                    if (!book.uploadedAt) {
                      handleBookUpload(book);
                    } else if (!book.downloadedAt) {
                      handleBookDownload(book, { queued: true });
                    }
                  }}
                >
                  {!book.uploadedAt && settings.autoUpload && importEnabled && (
                    <LiaCloudUploadAltSolid size={iconSize15} />
                  )}
                  {book.uploadedAt && !book.downloadedAt && (
                    <LiaCloudDownloadAltSolid size={iconSize15} />
                  )}
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default BookItem;
