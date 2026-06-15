import clsx from 'clsx';
import { MdCheckCircle, MdCheckCircleOutline } from 'react-icons/md';
import {
  LiaCloudUploadAltSolid,
  LiaExclamationTriangleSolid,
  LiaInfoCircleSolid,
  LiaLockSolid,
  LiaSpinnerSolid,
} from 'react-icons/lia';

import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslation } from '@/hooks/useTranslation';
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
  showBookDetailsModal,
}) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { appService } = useEnv();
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
        {/* Private/"anonymous" marker (weread-style): the user's OWN imported
            books carry a small lock in the bottom-left corner so they read apart
            from admin 书库 books at a glance. Icon-only (a glyph, not colour
            alone) so it stays legible on monochrome e-ink. */}
        {book.isUserImported && (
          <div
            className={clsx(
              'absolute bottom-1 start-1',
              'flex items-center justify-center rounded-sm p-0.5',
              'bg-base-content/65 text-base-100',
              'pointer-events-none',
            )}
            aria-label={_('Private')}
            title={_('Private')}
          >
            <LiaLockSolid aria-hidden className='h-3 w-3' />
          </div>
        )}
        {/* task 06-15-pdf-ocr-searchable (PR2): scanned-PDF OCR placeholder.
            'processing' → a dim overlay + spinning badge signals the book is
            being made searchable and isn't openable yet. 'failed' → a static
            warning badge tells the user OCR gave up (the book is still readable
            as the original scan). Icon + 1px border so it reads on monochrome
            e-ink (not colour alone). */}
        {book.ocrStatus === 'processing' && (
          <>
            <div className='pointer-events-none absolute inset-0 bg-black opacity-30'></div>
            <div
              className={clsx(
                'absolute inset-x-1 top-1',
                'flex items-center justify-center gap-1 rounded-sm px-1 py-0.5',
                // Colored themes: dim badge + light glyph. E-ink: `eink-bordered`
                // forces a base-100 (white) interior + 1px border, so the dark
                // bg/light text must NOT apply there or the icon+label would be
                // invisible (base-100 on base-100). Let the glyph inherit
                // base-content (dark) on e-ink instead.
                'not-eink:bg-base-content/70 not-eink:text-base-100 eink-bordered',
                'pointer-events-none text-[0.6rem] leading-tight',
              )}
              aria-label={_('Making searchable…')}
              title={_('Making searchable…')}
            >
              <LiaSpinnerSolid aria-hidden className='h-3 w-3 animate-spin' />
              <span className='line-clamp-1'>{_('OCR…')}</span>
            </div>
          </>
        )}
        {book.ocrStatus === 'failed' && (
          <div
            className={clsx(
              'absolute start-1 top-1',
              'flex items-center justify-center rounded-sm p-0.5',
              // See the 'processing' badge above: keep the dark bg/light glyph
              // off e-ink, and let `eink-bordered` (white interior + border)
              // pair with an inherited base-content glyph on e-ink.
              'not-eink:bg-base-content/70 not-eink:text-base-100 eink-bordered',
              'pointer-events-none',
            )}
            aria-label={_('OCR failed')}
            title={_('OCR failed — readable but not searchable')}
          >
            <LiaExclamationTriangleSolid aria-hidden className='h-3 w-3' />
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
              // Manual cloud-upload — only for the user's OWN imported books that
              // aren't in their personal cloud yet, so they can push them up for
              // cross-device reading. Admin 书库 books are already in the cloud
              // and auto-download on open, so they show no transfer button here;
              // download is never manual in this deployment.
              importEnabled &&
              book.isUserImported &&
              !book.uploadedAt && (
                <button
                  aria-label={_('Upload Book')}
                  className='show-cloud-button -m-2 p-2'
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    if (!user) {
                      navigateToLogin(router);
                      return;
                    }
                    handleBookUpload(book);
                  }}
                >
                  <LiaCloudUploadAltSolid size={iconSize15} />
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
