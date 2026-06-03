import clsx from 'clsx';
import Image from 'next/image';
import { memo, useEffect, useRef, useState } from 'react';
import { Book } from '@/types/book';
import { LibraryCoverFitType, LibraryViewModeType } from '@/types/settings';
import { formatAuthors, formatTitle } from '@/utils/book';

interface BookCoverProps {
  book: Book;
  mode?: LibraryViewModeType;
  coverFit?: LibraryCoverFitType;
  className?: string;
  imageClassName?: string;
  showSpine?: boolean;
  isPreview?: boolean;
  onImageError?: () => void;
}

const BookCover: React.FC<BookCoverProps> = memo<BookCoverProps>(
  ({
    book,
    mode = 'grid',
    coverFit = 'crop',
    showSpine = false,
    className,
    imageClassName,
    isPreview,
    onImageError,
  }) => {
    const coverRef = useRef<HTMLDivElement>(null);
    const [imageLoaded, setImageLoaded] = useState(false);
    const [imageError, setImageError] = useState(false);

    const fallbackTitle = formatTitle(book.title);
    const fallbackAuthor = formatAuthors(book.author || book.metadata?.author || '');

    // Precedence: metadata-provider cover, then the local/transient blob, then
    // the stable platform-served cover URL (B4a `coverUrl`, e.g.
    // /api/storage/cover) as a last resort. generateCoverImageUrl already folds
    // coverUrl into coverImageUrl when no real local cover exists, but we also
    // read coverUrl directly here as defense-in-depth so a synced cover renders
    // even on a code path that skipped generateCoverImageUrl (or after a
    // save/reload that stripped the transient coverImageUrl). When none exist we
    // must not mount <Image> with an `undefined` src — Next throws and the cover
    // goes blank. Render the fallback placeholder directly instead.
    const coverUrl = book.metadata?.coverImageUrl || book.coverImageUrl || book.coverUrl;
    const hasCoverUrl = Boolean(coverUrl);

    const shouldShowSpine = showSpine && imageLoaded && !imageError;

    const toggleImageVisibility = (showImage: boolean) => {
      if (coverRef.current) {
        const coverImage = coverRef.current.querySelector('.cover-image');
        const fallbackCover = coverRef.current.querySelector('.fallback-cover');
        if (coverImage) {
          coverImage.classList.toggle('invisible', !showImage);
        }
        if (fallbackCover) {
          fallbackCover.classList.toggle('invisible', showImage);
        }
      }
    };

    const handleImageLoad = () => {
      setImageLoaded(true);
      setImageError(false);
      toggleImageVisibility(true);
    };

    const handleImageError = () => {
      setImageLoaded(false);
      setImageError(true);
      toggleImageVisibility(false);
      onImageError?.();
    };

    useEffect(() => {
      // When a cover URL is present, default to showing the image (its onLoad /
      // onError flips visibility from there). When absent, the fallback is the
      // only thing rendered, so leave it visible.
      if (hasCoverUrl) {
        toggleImageVisibility(true);
      }
    }, [hasCoverUrl, book.metadata?.coverImageUrl, book.coverImageUrl]);

    return (
      <div
        ref={coverRef}
        className={clsx('book-cover-container relative flex h-full w-full', className)}
      >
        {coverUrl &&
          (coverFit === 'crop' ? (
            <>
              <Image
                src={coverUrl}
                alt={book.title}
                fill={true}
                loading='lazy'
                className={clsx('cover-image crop-cover-img object-cover', imageClassName)}
                onLoad={handleImageLoad}
                onError={handleImageError}
              />
              <div
                className={`book-spine absolute inset-0 ${shouldShowSpine ? 'visible' : 'invisible'}`}
              />
            </>
          ) : (
            <div className={clsx('flex h-full w-full justify-start')}>
              <div
                className={clsx(
                  'flex h-full max-h-full items-end',
                  mode === 'grid' ? 'items-end' : 'items-center',
                )}
              >
                <Image
                  src={coverUrl}
                  alt={book.title}
                  width={0}
                  height={0}
                  sizes='100vw'
                  loading='lazy'
                  className={clsx(
                    'cover-image fit-cover-img h-auto max-h-full w-auto max-w-full shadow-md',
                    imageClassName,
                  )}
                  onLoad={handleImageLoad}
                  onError={handleImageError}
                />
                <div
                  className={`book-spine absolute inset-0 ${shouldShowSpine ? 'visible' : 'invisible'}`}
                />
              </div>
            </div>
          ))}

        {/* Neutral placeholder cover (no real art). A single, restrained neutral
            surface (`bg-base-200`) + a thin left book-spine edge + precise
            typography — deliberately NOT a hash-derived colour, per product
            direction ("no colourful covers"). E-ink degrades to white + 1px
            border + dark serif text (set via the `eink:` overrides) so the title
            still reads crisply on monochrome. */}
        <div
          className={clsx(
            'fallback-cover bg-base-200 absolute inset-0 flex flex-col overflow-hidden',
            // With a cover URL the fallback starts hidden (image onLoad/onError
            // toggles it). Without one, it is the visible content.
            hasCoverUrl && 'invisible',
            // E-ink: flat white + crisp border, dark ink text.
            'eink:border eink:border-base-content eink:!bg-base-100',
            imageClassName,
          )}
        >
          {/* Left book-spine edge: a thin neutral band for a touch of depth.
              Hidden on e-ink (the border carries delineation). */}
          <span
            aria-hidden
            className='not-eink:block bg-base-300 absolute inset-y-0 start-0 hidden w-[5%] min-w-[3px] max-w-[10px] opacity-60'
          />
          <div
            className={clsx(
              'flex flex-1 flex-col',
              // Title sits toward the upper-left for an editorial, book-jacket
              // feel; preview chips center it since there's no room for an axis.
              isPreview ? 'items-center justify-center text-center' : 'justify-start',
              isPreview ? 'p-1' : mode === 'grid' ? 'px-3 pb-3 pt-4' : 'px-2.5 py-3',
            )}
          >
            <span
              className={clsx(
                'text-base-content font-serif font-semibold leading-tight tracking-tight',
                'eink:!text-base-content',
                isPreview
                  ? 'line-clamp-2 text-[0.55em]'
                  : mode === 'grid'
                    ? 'line-clamp-3 text-[0.95rem] sm:text-base'
                    : 'line-clamp-2 text-sm',
              )}
            >
              {fallbackTitle}
            </span>
            {fallbackAuthor && (
              <span
                className={clsx(
                  'text-base-content/60 mt-auto font-sans font-medium',
                  'eink:!text-base-content',
                  isPreview
                    ? 'line-clamp-1 pt-1 text-[0.4em]'
                    : mode === 'grid'
                      ? 'line-clamp-1 pt-2 text-[0.7rem]'
                      : 'line-clamp-1 pt-1.5 text-xs',
                )}
              >
                {fallbackAuthor}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.book.coverImageUrl === nextProps.book.coverImageUrl &&
      prevProps.book.coverUrl === nextProps.book.coverUrl &&
      prevProps.book.metadata?.coverImageUrl === nextProps.book.metadata?.coverImageUrl &&
      // Title/author drive the generative placeholder palette + text, so an
      // edit must re-render (updatedAt usually changes too, but compare directly
      // as defense-in-depth for paths that mutate the title in place).
      prevProps.book.title === nextProps.book.title &&
      prevProps.book.author === nextProps.book.author &&
      prevProps.book.updatedAt === nextProps.book.updatedAt &&
      prevProps.mode === nextProps.mode &&
      prevProps.coverFit === nextProps.coverFit &&
      prevProps.isPreview === nextProps.isPreview &&
      prevProps.showSpine === nextProps.showSpine &&
      prevProps.className === nextProps.className &&
      prevProps.imageClassName === nextProps.imageClassName
    );
  },
);

BookCover.displayName = 'BookCover';

export default BookCover;
