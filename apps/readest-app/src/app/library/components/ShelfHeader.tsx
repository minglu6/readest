'use client';

import clsx from 'clsx';
import React, { useCallback, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { FaSearch } from 'react-icons/fa';
import { IoMdCloseCircle } from 'react-icons/io';
import { MdChevronLeft } from 'react-icons/md';

import { useTranslation } from '@/hooks/useTranslation';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { navigateToLibrary } from '@/utils/nav';
import { debounce } from '@/utils/debounce';
import SyncButton from './SyncButton';

interface ShelfHeaderProps {
  /** Leave the shelf view, back to the default library/bookstore view. */
  onClose: () => void;
  /** Pull the cloud library — same handler the titlebar used to wire to SyncButton. */
  onPullLibrary: (fullRefresh?: boolean, verbose?: boolean) => void;
}

/**
 * Header for the dedicated shelf view (weread-style "我的书架").
 *
 * The user asked for the two "shelf-only" affordances — sync and shelf search —
 * to live here rather than in the global titlebar, mirroring weread where those
 * belong to the shelf. So this row carries:
 *  - the "My Shelf" title + a "Back to Library" link,
 *  - a compact shelf search box, and
 *  - the sync entry (`SyncButton`, moved out of `LibraryHeader`).
 *
 * The search box drives the same `q` URL param the library search uses — phase ②
 * already taught `Bookshelf.filteredBooks` to stack the `shelf` dimension with
 * `q`, so when `?shelf=1&q=…` the grid only shows shelf books matching the term.
 * We don't fork the search plumbing; we just feed the same channel (debounced
 * `navigateToLibrary`, the exact pattern `LibraryHero`/`LibraryHeader` use),
 * preserving `shelf=1` and every other param.
 */
const ShelfHeader: React.FC<ShelfHeaderProps> = ({ onClose, onPullLibrary }) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const iconSize = useResponsiveSize(18);
  const [searchQuery, setSearchQuery] = useState(searchParams?.get('q') ?? '');

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedUpdateQueryParam = useCallback(
    debounce((value: string) => {
      // Preserve every existing param (notably shelf=1) so searching never
      // drops us out of the shelf view.
      const params = new URLSearchParams(searchParams?.toString());
      if (value) {
        params.set('q', value);
      } else {
        params.delete('q');
      }
      navigateToLibrary(router, params.toString());
    }, 500),
    [router, searchParams],
  );

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    debouncedUpdateQueryParam(value);
  };

  const clearSearch = () => {
    setSearchQuery('');
    debouncedUpdateQueryParam('');
  };

  return (
    // CENTERED content column — same `mx-auto max-w-[1180px]` as the bookshelf
    // grid — so the header sits over the grid instead of hugging the full-page
    // edges. The inline padding is bumped one step past the grid container
    // (`sm:px-8` vs the grid's `sm:px-6`) by exactly the per-cell `sm:px-2` the
    // bookshelf items add, so the title lines up with the first cover's LEFT
    // edge and the search/sync line up with the last cover's RIGHT edge
    // (weread-style: the username heading sits flush with the cover row), not
    // 8px off. Base padding stays `px-4` (cells have no inline padding there).
    <div className='mx-auto flex w-full max-w-[1180px] flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-8'>
      <div className='flex items-center gap-3'>
        <h1 className='text-bold-in-eink text-base-content text-lg font-semibold leading-tight'>
          {_('My Shelf')}
        </h1>
        <button
          type='button'
          onClick={onClose}
          className={clsx(
            'flex items-center gap-1',
            'text-base-content/70 hover:text-base-content text-sm font-medium',
            'focus-visible:ring-base-content/15 rounded focus-visible:outline-none focus-visible:ring-2',
          )}
          aria-label={_('Back to Library')}
        >
          <MdChevronLeft size={iconSize} aria-hidden />
          <span className='underline-offset-4 hover:underline'>{_('Back to Library')}</span>
        </button>
      </div>
      <div className='flex items-center gap-x-2 sm:gap-x-3'>
        {/* Compact shelf search. Lighter than the hero box (it sits in a header
            row, not as the page's centerpiece), but reuses the same soft surface
            + 1px ring; e-ink swaps to its own border via `eink-bordered`. */}
        <div className='relative flex h-8 w-44 items-center sm:w-56'>
          <span className='text-base-content/50 pointer-events-none absolute ps-3'>
            <FaSearch className='h-3.5 w-3.5' />
          </span>
          <input
            type='text'
            value={searchQuery}
            placeholder={_('Search my shelf')}
            onChange={handleSearchChange}
            spellCheck='false'
            aria-label={_('Search my shelf')}
            className={clsx(
              'eink-bordered h-8 w-full rounded-full pe-8 ps-9 text-sm font-normal',
              'bg-base-100/80 border-base-content/10 not-eink:border',
              'not-eink:shadow-sm placeholder:text-base-content/50 text-base-content truncate',
              'focus:border-base-content/20 focus:outline-none focus:ring-0',
            )}
          />
          {searchQuery && (
            <button
              type='button'
              onClick={clearSearch}
              className='text-base-content/40 hover:text-base-content/60 absolute end-2'
              aria-label={_('Clear Search')}
            >
              <IoMdCloseCircle className='h-4 w-4' />
            </button>
          )}
        </div>
        <SyncButton onPullLibrary={onPullLibrary} />
      </div>
    </div>
  );
};

export default ShelfHeader;
