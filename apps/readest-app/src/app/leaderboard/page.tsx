'use client';

import clsx from 'clsx';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { PiInfo } from 'react-icons/pi';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useTheme } from '@/hooks/useTheme';
import { useThemeStore } from '@/store/themeStore';
import { useTranslation } from '@/hooks/useTranslation';
import { navigateToLibrary } from '@/utils/nav';
import { Toast } from '@/components/Toast';
import {
  splitReadingTime,
  type LeaderboardPeriod,
  type LeaderboardScope,
} from '@/libs/leaderboard';
import LeaderboardHeader from './components/LeaderboardHeader';
import LeaderboardList from './components/LeaderboardList';
import ProgressCompare from './components/ProgressCompare';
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
  // Default scope=all so the page's out-of-the-box behaviour is unchanged.
  const [scope, setScope] = useState<LeaderboardScope>('all');
  // `undefined` => let the API pick the viewer's first department; once the user
  // explicitly picks one we pin it here.
  const [department, setDepartment] = useState<string | undefined>(undefined);
  const { data, loading, error } = useLeaderboard(period, scope, department);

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
  // switching week/all or all/dept updates both the big number and the rank line
  // together — the label under the ring makes the active board explicit.
  const headlineMs = data?.self?.totalMs ?? 0;
  const { hours, minutes } = splitReadingTime(headlineMs);
  const ringFraction = headlineMs / WEEKLY_RING_TARGET_MS;
  const selfRank = data?.self?.rank ?? null;
  const isDept = scope === 'dept';

  // The global board returns `availableDepartments: []`, so only trust the
  // department list once the loaded board is actually dept-scoped — otherwise
  // switching scope=all -> dept would flash the "no department" empty state for
  // one frame on the stale global data the hook keeps during the re-fetch.
  const deptDataReady = isDept && data?.scope === 'dept';
  const availableDepartments = deptDataReady ? data.availableDepartments : [];
  // The viewer has no team: the dept board loaded but the API reports an empty
  // department roster — show a friendly empty state instead of an error.
  const hasNoDepartment = deptDataReady && availableDepartments.length === 0;
  // Which department chip is "active" — the explicit pick, else whatever the API
  // resolved, else the first available one.
  const activeDepartment = department ?? data?.department ?? availableDepartments[0] ?? null;

  const handleScopeChange = (next: LeaderboardScope) => {
    setScope(next);
    // Reset the explicit department pick when leaving the dept board so the API
    // re-picks the viewer's first department next time.
    if (next === 'all') setDepartment(undefined);
  };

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
          <div className='mb-3'>
            <h1 className='text-lg font-semibold tracking-tight'>{_('Leaderboard')}</h1>
            <p className='text-base-content/70 text-sm leading-relaxed'>
              {_('See how your reading time stacks up across everyone.')}
            </p>
          </div>

          {/* P0 privacy guard-rail: a low-key, always-visible transparency note
              telling readers what is shared and what is NOT. */}
          <div className='border-base-200 bg-base-200/40 eink-bordered text-base-content/60 mb-6 flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed'>
            <PiInfo className='mt-0.5 h-3.5 w-3.5 shrink-0' aria-hidden='true' />
            <span>
              {_(
                'Reading time is visible to everyone to encourage a shared reading culture and personal growth. Only the duration is counted — never which book you read.',
              )}
            </span>
          </div>

          {/* Headline: big number + ring for the viewer's own standing. */}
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

            {/* Personal progress (this week vs last week) — the "compare with
                yourself" mitigation. Always shown; selfCompare is always present. */}
            {data?.selfCompare && <ProgressCompare selfCompare={data.selfCompare} />}

            {selfRank !== null && (
              <div className='text-base-content/70 text-sm'>
                {isDept
                  ? period === 'week'
                    ? _('Your weekly rank in your department: #{{rank}}', { rank: selfRank })
                    : _('Your all-time rank in your department: #{{rank}}', { rank: selfRank })
                  : period === 'week'
                    ? _('Your weekly rank: #{{rank}}', { rank: selfRank })
                    : _('Your all-time rank: #{{rank}}', { rank: selfRank })}
              </div>
            )}
          </div>

          {/* Week / All-time switch. */}
          <div className='bg-base-200 eink-bordered mb-3 flex w-full rounded-full p-1'>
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

          {/* Scope switch: global board vs the viewer's own department. The dept
              board gives mid/low global-rank readers a reachable Top-N. */}
          <div className='bg-base-200 eink-bordered mb-3 flex w-full rounded-full p-1'>
            {[
              { key: 'all' as const, label: _('Everyone') },
              { key: 'dept' as const, label: _('My Department') },
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => handleScopeChange(tab.key)}
                aria-pressed={scope === tab.key}
                className={clsx(
                  'flex-1 rounded-full py-1.5 text-sm font-medium transition-colors duration-150',
                  scope === tab.key
                    ? 'btn-primary bg-base-100 text-base-content eink-bordered shadow-sm'
                    : 'text-base-content/60 hover:text-base-content',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Department selector — only when the viewer belongs to more than one
              department, so a single-team reader isn't shown a pointless control. */}
          {isDept && availableDepartments.length > 1 && (
            <div className='mb-4 flex flex-wrap gap-1.5'>
              {availableDepartments.map((dept) => (
                <button
                  key={dept}
                  onClick={() => setDepartment(dept)}
                  aria-pressed={dept === activeDepartment}
                  className={clsx(
                    'rounded-full px-3 py-1 text-xs font-medium transition-colors duration-150',
                    dept === activeDepartment
                      ? 'btn-primary bg-primary text-primary-content eink-bordered'
                      : 'bg-base-200 text-base-content/60 eink-bordered hover:text-base-content',
                  )}
                >
                  {dept}
                </button>
              ))}
            </div>
          )}

          {loading && !data ? (
            <div className='flex min-h-40 items-center justify-center'>
              <span className='loading loading-lg not-eink:loading-dots eink:loading-spinner' />
            </div>
          ) : error ? (
            <div className='text-base-content/60 flex min-h-40 items-center justify-center text-sm'>
              {_('Failed to load leaderboard')}
            </div>
          ) : hasNoDepartment ? (
            <div className='card eink-bordered border-base-200 bg-base-100 border'>
              <div className='text-base-content/60 flex min-h-24 items-center justify-center px-4 text-center text-sm'>
                {_("You're not in a department yet, so there's no department board.")}
              </div>
            </div>
          ) : (
            <>
              <div className='text-base-content/55 mb-2 px-1 text-xs'>
                {_('{{count}} readers', { count: data?.entries.length ?? 0 })}
                {' · '}
                {isDept && activeDepartment ? activeDepartment : _('Everyone')}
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
