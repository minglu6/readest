import clsx from 'clsx';
import type React from 'react';
import { memo, useMemo } from 'react';
import type { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { SHOW_UNREAD_STATUS_BADGE } from '@/services/constants';
import StatusBadge from './StatusBadge';

interface ReadingProgressProps {
  book: Book;
}

const getProgressPercentage = (book: Book) => {
  if (!book.progress || !book.progress[1]) {
    return null;
  }
  if (book.progress && book.progress[1] === 1) {
    return 100;
  }
  const percentage = Math.round((book.progress[0] / book.progress[1]) * 100);
  return Math.max(0, Math.min(100, percentage));
};

const ReadingProgress: React.FC<ReadingProgressProps> = memo(
  ({ book }) => {
    const _ = useTranslation();
    const progressPercentage = useMemo(() => getProgressPercentage(book), [book]);

    if (book.readingStatus === 'finished') {
      return (
        <div className='flex justify-start'>
          <StatusBadge status={book.readingStatus}>{_('Finished')}</StatusBadge>
        </div>
      );
    }

    if (book.readingStatus === 'unread') {
      if (SHOW_UNREAD_STATUS_BADGE) {
        return (
          <div className='flex justify-start'>
            <StatusBadge status={book.readingStatus}>{_('Unread')}</StatusBadge>
          </div>
        );
      } else {
        return <div className='flex justify-start'></div>;
      }
    }

    if (progressPercentage === null || Number.isNaN(progressPercentage)) {
      return <div className='flex justify-start'></div>;
    }

    // Pair the percentage with a thin progress bar so reading progress is never
    // conveyed by text/color alone — the bar reads on e-ink (no color) and
    // satisfies WCAG 1.4.1 (don't rely on color to convey information).
    return (
      <div
        className='text-neutral-content/70 flex min-w-0 flex-1 items-center gap-1.5 text-xs'
        role='progressbar'
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPercentage}
        aria-label={`${progressPercentage}%`}
      >
        <span
          aria-hidden
          className={clsx(
            'eink-bordered relative h-1 min-w-6 flex-1 overflow-hidden rounded-full',
            'bg-base-content/15',
          )}
        >
          <span
            aria-hidden
            className='bg-primary absolute inset-y-0 start-0 rounded-full'
            style={{ width: `${progressPercentage}%` }}
          />
        </span>
        <span className='shrink-0 tabular-nums'>{progressPercentage}%</span>
      </div>
    );
  },
  (prevProps, nextProps) => {
    return (
      prevProps.book.hash === nextProps.book.hash &&
      prevProps.book.updatedAt === nextProps.book.updatedAt &&
      prevProps.book.readingStatus === nextProps.book.readingStatus
    );
  },
);

ReadingProgress.displayName = 'ReadingProgress';

export default ReadingProgress;
