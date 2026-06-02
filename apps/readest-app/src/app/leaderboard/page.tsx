'use client';

import clsx from 'clsx';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/hooks/useTheme';
import { useThemeStore } from '@/store/themeStore';
import { useTranslation } from '@/hooks/useTranslation';
import { navigateToLibrary } from '@/utils/nav';
import { Toast } from '@/components/Toast';
import { splitReadingTime, type LeaderboardPeriod } from '@/libs/leaderboard';
import LeaderboardHeader from './components/LeaderboardHeader';
import LeaderboardList from './components/LeaderboardList';
import ReadingRing from './components/ReadingRing';
import { useLeaderboard } from './hooks/useLeaderboard';

// Ceiling used to map the viewer's weekly minutes onto the headline ring. The
// ring is a motivational gauge, not a hard quota — 10h/week is a generous
// "heavy reader" target so casual readers still see meaningful arc movement.
const WEEKLY_RING_TARGET_MS = 10 * 60 * 60 * 1000;

const LeaderboardPage = () => {
  const _ = useTranslation();
  const router = useRouter();
  const { appService } = useEnv();
  const { token, user } = useAuth();
  const { safeAreaInsets, isRoundedWindow } = useThemeStore();

  const [period, setPeriod] = useState<LeaderboardPeriod>('week');
  const { data, loading, error } = useLeaderboard(period);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!mounted) return;
    const isAuthenticated = user && token && appService;
    if (isAuthenticated) return;
    const timer = setTimeout(() => {
      router.push('/auth?redirect=/leaderboard');
    }, 1000);
    return () => clearTimeout(timer);
  }, [mounted, user, token, appService, router]);

  useTheme({ systemUIVisible: false });

  const handleGoBack = () => {
    navigateToLibrary(router);
  };

  if (!mounted) {
    return null;
  }

  if (!user || !token || !appService) {
    return (
      <div className='mx-auto max-w-4xl px-4 py-8'>
        <div className='flex min-h-[300px] items-center justify-center p-6'>
          <div className='text-base-content animate-pulse'>{_('Loading...')}</div>
        </div>
      </div>
    );
  }

  // The headline mirrors the viewer's standing on the CURRENTLY SHOWN board, so
  // switching week/all updates both the big number and the rank line together —
  // the label under the ring ("This Week") makes the weekly default explicit.
  const headlineMs = data?.self?.totalMs ?? 0;
  const { hours, minutes } = splitReadingTime(headlineMs);
  const ringFraction = headlineMs / WEEKLY_RING_TARGET_MS;
  const selfRank = data?.self?.rank ?? null;

  return (
    <div
      className={clsx(
        'bg-base-100 full-height inset-0 select-none overflow-hidden',
        appService?.hasRoundedWindow && isRoundedWindow && 'window-border rounded-window',
      )}
    >
      <div
        className='flex h-full w-full flex-col items-center overflow-y-auto'
        style={{ paddingTop: `${safeAreaInsets?.top || 0}px` }}
      >
        <LeaderboardHeader onGoBack={handleGoBack} />
        <div className='w-full min-w-60 max-w-2xl px-4 pb-16 pt-16'>
          {/* DESIGN §2.9: every sub-page opens with a title + one-line description. */}
          <div className='mb-6'>
            <h1 className='text-lg font-semibold tracking-tight'>{_('Leaderboard')}</h1>
            <p className='text-base-content/70 text-sm leading-relaxed'>
              {_('See how your reading time stacks up across everyone.')}
            </p>
          </div>

          {/* Weekly headline: big number + ring for the viewer's own week. */}
          <div className='mb-8 flex flex-col items-center gap-3'>
            <ReadingRing fraction={ringFraction}>
              <span className='text-base-content/60 text-xs'>
                {period === 'week' ? _('This Week') : _('All Time')}
              </span>
              <div className='text-base-content flex items-baseline gap-1'>
                {hours > 0 && (
                  <>
                    <span className='text-3xl font-bold tabular-nums'>{hours}</span>
                    <span className='text-base-content/70 text-sm'>{_('h')}</span>
                  </>
                )}
                <span className='text-3xl font-bold tabular-nums'>{minutes}</span>
                <span className='text-base-content/70 text-sm'>{_('m')}</span>
              </div>
              <span className='text-base-content/50 text-[0.7rem]'>{_('Reading Time')}</span>
            </ReadingRing>
            {selfRank !== null && (
              <div className='text-base-content/70 text-sm'>
                {period === 'week'
                  ? _('Your weekly rank: #{{rank}}', { rank: selfRank })
                  : _('Your all-time rank: #{{rank}}', { rank: selfRank })}
              </div>
            )}
          </div>

          {/* Week / All-time switch. */}
          <div className='bg-base-200 eink-bordered mb-4 flex w-full rounded-full p-1'>
            {[
              { key: 'week' as const, label: _('Weekly') },
              { key: 'all' as const, label: _('All Time') },
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => setPeriod(tab.key)}
                aria-pressed={period === tab.key}
                className={clsx(
                  'flex-1 rounded-full py-1.5 text-sm font-medium transition-colors duration-150',
                  period === tab.key
                    ? 'btn-primary bg-base-100 text-base-content eink-bordered shadow-sm'
                    : 'text-base-content/60 hover:text-base-content',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {loading && !data ? (
            <div className='flex min-h-40 items-center justify-center'>
              <span className='loading loading-lg not-eink:loading-dots eink:loading-spinner' />
            </div>
          ) : error ? (
            <div className='text-base-content/60 flex min-h-40 items-center justify-center text-sm'>
              {_('Failed to load leaderboard')}
            </div>
          ) : (
            <>
              <div className='text-base-content/55 mb-2 px-1 text-xs'>
                {_('{{count}} readers', { count: data?.entries.length ?? 0 })}
                {' · '}
                {period === 'week' ? _('Last 7 days') : _('All Time')}
              </div>
              <LeaderboardList entries={data?.entries ?? []} currentUserId={user.userNo ?? null} />
            </>
          )}
        </div>
        <Toast />
      </div>
    </div>
  );
};

export default LeaderboardPage;
