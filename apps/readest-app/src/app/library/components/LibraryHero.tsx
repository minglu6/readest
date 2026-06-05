import clsx from 'clsx';
import Image from 'next/image';
import * as React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PiMagnifyingGlass } from 'react-icons/pi';

import { Book } from '@/types/book';
import { useTranslation } from '@/hooks/useTranslation';
import { navigateToLibrary } from '@/utils/nav';
import { deriveCollections } from '../utils/libraryUtils';

interface LibraryHeroProps {
  /** The full (non-deleted) library; used to derive popular-search capsules. */
  libraryBooks: Book[];
}

const RECENT_SEARCH_KEY = 'library-recent-searches';
const MAX_RECENT_SEARCHES = 8;

/** Load recent library searches from localStorage (mirrors the reader SearchBar). */
const loadRecentSearches = (): string[] => {
  if (typeof window === 'undefined') return [];
  try {
    const saved = localStorage.getItem(RECENT_SEARCH_KEY);
    const parsed = saved ? (JSON.parse(saved) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
};

/**
 * The library entry panel: a prominent rounded search box and a row of capsule
 * shortcuts (recent searches, falling back to the library's largest collections).
 * Rendered only in the default browsing state (the page gates it the same way it
 * gates discovery).
 *
 * The search box and the capsules both drive the `q` URL param, the exact same
 * channel the titlebar search uses, so search behaviour stays unified — the hero
 * is purely a more inviting entry point, it does not fork the search plumbing.
 */
const LibraryHero: React.FC<LibraryHeroProps> = ({ libraryBooks }) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [value, setValue] = useState('');
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    setRecent(loadRecentSearches());
  }, []);

  // Capsule shortcuts: recent searches first; when there is no history yet, fall
  // back to the library's biggest collections so the row is never empty and the
  // user gets a real "jump to a shelf" affordance on a fresh install.
  const capsules = useMemo(() => {
    if (recent.length > 0) return recent.slice(0, MAX_RECENT_SEARCHES);
    const collections = deriveCollections(libraryBooks.filter((book) => !book.deletedAt));
    return collections.slice(0, MAX_RECENT_SEARCHES).map((collection) => collection.name);
  }, [recent, libraryBooks]);

  const runSearch = useCallback(
    (term: string) => {
      const trimmed = term.trim();
      const params = new URLSearchParams(searchParams?.toString());
      if (trimmed) {
        params.set('q', trimmed);
        const next = [trimmed, ...recent.filter((t) => t !== trimmed)].slice(
          0,
          MAX_RECENT_SEARCHES,
        );
        setRecent(next);
        try {
          localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
        } catch {
          // Best-effort; a full/blocked localStorage just means no persistence.
        }
      } else {
        params.delete('q');
      }
      navigateToLibrary(router, params.toString());
    },
    [recent, router, searchParams],
  );

  return (
    <div className='library-hero mx-auto flex w-full max-w-[1180px] flex-col items-center gap-5 px-4 pb-7 pt-8 sm:px-6 sm:pb-9 sm:pt-12'>
      {/* Brand lockup above the search field — a small app emblem beside the
          bold brand name, centered as one unit (the weread pattern). The name is
          the literal brand string, not a translated key. `text-base-content`
          keeps it legible across colour themes and e-ink (the logo flattens on
          monochrome, which is acceptable). */}
      <div className='flex items-center justify-center gap-2.5'>
        <Image
          src='/icon.png'
          alt=''
          width={36}
          height={36}
          priority
          className='h-9 w-9 rounded-lg'
        />
        <span className='text-base-content text-2xl font-bold tracking-wide'>阳光读书</span>
      </div>
      {/* Compact search entry only — no oversized greeting/title block. The
          titlebar already labels the page as the library, so a big hero heading
          just pushed the actual books below the fold; weread keeps the top light
          and gets you to covers fast. Colour themes get a soft surface + 1px ring
          + focus lift; e-ink swaps to its own 1px border so the field reads on
          monochrome too. */}
      <form
        role='search'
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(value);
        }}
        className='w-full max-w-3xl'
      >
        <label
          className={clsx(
            'group flex items-center gap-3 rounded-full px-4 py-3 sm:px-5 sm:py-3.5',
            'eink-bordered bg-base-100/90 border-base-content/10 not-eink:border',
            'not-eink:shadow-sm',
            'transition-colors duration-150',
            'hover:bg-base-100',
            'focus-within:border-base-content/25',
          )}
        >
          <PiMagnifyingGlass aria-hidden className='text-base-content/45 h-5 w-5 shrink-0' />
          <input
            type='text'
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={_('Search Books...')}
            spellCheck='false'
            aria-label={_('Search Books...')}
            className={clsx(
              'w-full bg-transparent text-base font-normal',
              'placeholder:text-base-content/45 text-base-content',
              'focus:outline-none',
            )}
          />
        </label>
      </form>

      {capsules.length > 0 && (
        <div className='flex flex-col items-center gap-2'>
          <span className='text-base-content/45 px-1 text-xs font-medium uppercase tracking-wide'>
            {recent.length > 0 ? _('Recent Searches') : _('Popular')}
          </span>
          <div className='flex flex-wrap justify-center gap-2'>
            {capsules.map((term) => (
              <button
                key={term}
                type='button'
                onClick={() => runSearch(term)}
                className={clsx(
                  'eink-bordered rounded-full px-3.5 py-1.5',
                  'bg-base-100 border-base-content/10 not-eink:border shrink-0',
                  'text-base-content/80 text-sm font-medium',
                  'not-eink:shadow-sm transition-colors duration-150',
                  'hover:border-base-content/20 hover:bg-base-200/60 hover:text-base-content',
                  'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
                )}
              >
                <span className='line-clamp-1'>{term}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default LibraryHero;
