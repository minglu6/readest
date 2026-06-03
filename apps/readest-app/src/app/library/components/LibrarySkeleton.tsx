import * as React from 'react';
import clsx from 'clsx';

interface LibrarySkeletonProps {
  /** Number of placeholder cards to render. */
  count?: number;
}

/**
 * Skeleton grid shown while the library is loading / first sync is in flight and
 * no books have rendered yet — a content-shaped placeholder reads as "loading"
 * far better than a bare spinner. Mirrors the bookshelf grid's responsive column
 * scale and cover aspect ratio so the real grid swaps in without a layout jump.
 *
 * On e-ink the `animate-pulse` shimmer is suppressed (slow refresh makes
 * animation distracting); the static 1px-bordered placeholders still read as
 * "loading".
 */
const LibrarySkeleton: React.FC<LibrarySkeletonProps> = ({ count = 12 }) => {
  return (
    <div
      role='status'
      aria-busy='true'
      className={clsx(
        'library-skeleton grid gap-x-4 gap-y-1 px-4 pt-3 sm:gap-x-5 sm:px-4 sm:pt-4',
        'grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 2xl:grid-cols-10',
      )}
    >
      {Array.from({ length: count }).map((_unused, index) => (
        <div key={index} className='flex flex-col py-2 sm:px-4 sm:py-4'>
          <div
            className={clsx(
              'bookitem-main bg-base-content/10 eink-bordered aspect-[28/41] w-full rounded-md',
              'not-eink:animate-pulse',
            )}
          />
          <div className='mt-2 flex flex-col gap-1.5'>
            <div className='bg-base-content/10 not-eink:animate-pulse h-2.5 w-full rounded-full' />
            <div className='bg-base-content/10 not-eink:animate-pulse h-2.5 w-2/3 rounded-full' />
          </div>
        </div>
      ))}
    </div>
  );
};

export default LibrarySkeleton;
