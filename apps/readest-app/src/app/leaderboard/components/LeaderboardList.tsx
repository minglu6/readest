import clsx from 'clsx';
import React from 'react';
import { PiUserCircleFill } from 'react-icons/pi';
import { useTranslation } from '@/hooks/useTranslation';
import { formatReadingTime, type LeaderboardEntry } from '@/libs/leaderboard';

interface LeaderboardListProps {
  entries: LeaderboardEntry[];
  /** userNo of the viewer, so their row can be highlighted. */
  currentUserId: string | null;
}

/** Top-3 ranks get a colored medal badge; everyone else gets a plain number. */
const MEDAL_CLASS: Record<number, string> = {
  1: 'bg-[#E8B33A] text-white',
  2: 'bg-[#A8B0B8] text-white',
  3: 'bg-[#C08457] text-white',
};

const RankBadge: React.FC<{ rank: number }> = ({ rank }) => {
  const medal = MEDAL_CLASS[rank];
  return (
    <span
      className={clsx(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums',
        medal ? clsx(medal, 'eink-bordered') : 'text-base-content/55',
      )}
    >
      {rank}
    </span>
  );
};

const LeaderboardList: React.FC<LeaderboardListProps> = ({ entries, currentUserId }) => {
  const _ = useTranslation();

  if (entries.length === 0) {
    return (
      <div className='card eink-bordered border-base-200 bg-base-100 border'>
        <div className='text-base-content/60 flex min-h-24 items-center justify-center px-4 text-sm'>
          {_('No reading time yet')}
        </div>
      </div>
    );
  }

  return (
    <div className='card eink-bordered border-base-200 bg-base-100 border'>
      <ul className='divide-base-200 divide-y'>
        {entries.map((entry) => {
          const isSelf = !!currentUserId && entry.userId === currentUserId;
          return (
            <li
              key={entry.userId}
              className={clsx(
                'flex min-h-14 items-center gap-3 px-4 py-2.5',
                isSelf && 'bg-primary/10',
              )}
            >
              <RankBadge rank={entry.rank} />
              <PiUserCircleFill className='text-base-content/35 h-9 w-9 shrink-0' />
              <div className='flex min-w-0 flex-1 flex-col'>
                <span className='text-base-content truncate text-sm font-medium'>
                  {entry.name}
                  {isSelf && (
                    <span className='text-primary ms-1.5 text-xs font-normal'>{_('You')}</span>
                  )}
                </span>
                <span className='text-base-content/55 truncate text-xs'>
                  {_('{{count}} books', { count: entry.booksCount })}
                </span>
              </div>
              <span className='text-base-content shrink-0 text-sm font-semibold tabular-nums'>
                {formatReadingTime(entry.totalMs)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

export default LeaderboardList;
