/**
 * Reading-time leaderboard shared logic (Epic C3 of task
 * `06-02-platform-uplift`).
 *
 * The pure helpers here (`formatReadingTime`, `maskUserId`) are unit-tested in
 * isolation and reused by the leaderboard API route (`/api/reading-leaderboard`)
 * and the leaderboard page so the display rules stay in one place. Aggregation
 * itself happens in the DB (`reading_leaderboard` / `reading_user_rank` RPCs);
 * formatting is done on the client per C3 spec.
 */

import { getAPIBaseUrl } from '@/services/environment';
import { getAccessToken } from '@/utils/access';
import { fetchWithTimeout } from '@/utils/fetch';

/** Which board the client is asking for. */
export type LeaderboardPeriod = 'week' | 'all';

/**
 * Which roster the board is scoped to:
 *  - `all`  — the global, full-roster board (default; backwards-compatible).
 *  - `dept` — a department-relative board (RANK() within the viewer's team).
 *
 * P0 enterprise-intranet mitigation: a within-department board gives mid/low
 * global-rank readers a reachable Top-N inside their own team. There is NO
 * opt-out / anonymous scope by decision (2026-06-04).
 */
export type LeaderboardScope = 'all' | 'dept';

/** Default Top-N size returned by the API. */
export const LEADERBOARD_TOP_N = 100;

/** Hard upper bound on the requested limit (defence against `?limit=99999`). */
export const LEADERBOARD_MAX_LIMIT = 500;

/** Weekly window length — the "近7天" cutoff for the weekly board. */
export const WEEK_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** One entry on the public board (top-N list). */
export interface LeaderboardEntry {
  rank: number;
  userId: string;
  /** Real name from `user_registry` (user_code), or a masked fallback. */
  name: string;
  totalMs: number;
  booksCount: number;
}

/** The viewer's own standing — present even when outside the top-N list. */
export interface LeaderboardSelf {
  rank: number;
  totalMs: number;
  booksCount: number;
}

/**
 * The viewer's this-week vs last-week active reading time. A personal-progress
 * signal (P0 #6) that's always returned regardless of scope; both values are 0
 * when the viewer has no sessions in the respective window.
 */
export interface SelfCompare {
  thisWeekMs: number;
  prevWeekMs: number;
}

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  /** Which roster this board covers. */
  scope: LeaderboardScope;
  /**
   * The department this board is scoped to (only meaningful when `scope='dept'`).
   * `null` for the global board, or when a `dept` viewer has no department.
   */
  department: string | null;
  /** The viewer's department list, for a client-side department selector. */
  availableDepartments: string[];
  entries: LeaderboardEntry[];
  /** `null` when the viewer has no qualifying sessions in this window. */
  self: LeaderboardSelf | null;
  /** The viewer's this-week vs last-week compare (always present). */
  selfCompare: SelfCompare;
}

/** Coerce an arbitrary query param into a valid period (defaults to `week`). */
export const parsePeriod = (value: unknown): LeaderboardPeriod =>
  value === 'all' ? 'all' : 'week';

/** Coerce an arbitrary query param into a valid scope (defaults to `all`). */
export const parseScope = (value: unknown): LeaderboardScope => (value === 'dept' ? 'dept' : 'all');

/**
 * Resolve the `since` cutoff for a board. `week` => now-7d; `all` => `null`
 * (no lower bound). `now` is injectable so the API + tests are deterministic.
 */
export const periodSince = (period: LeaderboardPeriod, now: number = Date.now()): Date | null =>
  period === 'week' ? new Date(now - WEEK_WINDOW_MS) : null;

/**
 * Clamp a caller-supplied limit into `[1, LEADERBOARD_MAX_LIMIT]`, defaulting to
 * `LEADERBOARD_TOP_N` for missing / non-numeric / non-positive input.
 */
export const clampLimit = (
  raw: unknown,
  fallback: number = LEADERBOARD_TOP_N,
  max: number = LEADERBOARD_MAX_LIMIT,
): number => {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.trunc(n), max);
};

/**
 * Privacy fallback when a user has reading sessions but no `user_registry`
 * row (so no real name). Keeps the head + tail, masks the middle, so two
 * different ids stay visually distinguishable without exposing the full
 * opaque userNo. Short ids (<= 4 chars) collapse to a fixed mask.
 */
export const maskUserId = (userId: string): string => {
  if (!userId) return '****';
  if (userId.length <= 4) return '****';
  const head = userId.slice(0, 2);
  const tail = userId.slice(-2);
  return `${head}****${tail}`;
};

/**
 * Format active reading milliseconds for display.
 *
 *  - `< 1 min`  => "<1m" (so a freshly-opened book never shows a bare "0m").
 *  - `< 1 hour` => "Xm".
 *  - `>= 1 hour` => "Xh Ym" (the "m" part is dropped when it's a round hour).
 *
 * Returns parts as plain ASCII so the caller can wrap units in translated
 * strings if needed; the page composes the final string from `_('h')` / `_('m')`
 * but the bare-number test surface lives here.
 */
export const formatReadingTime = (totalMs: number): string => {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return '0m';
  const totalMinutes = Math.floor(totalMs / 60_000);
  if (totalMinutes < 1) return '<1m';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
};

/**
 * Split active reading milliseconds into `{ hours, minutes }` integer parts for
 * the big "本周阅读时长" headline (so the page can render the number + unit with
 * its own typography / i18n rather than parsing a pre-joined string).
 */
export const splitReadingTime = (totalMs: number): { hours: number; minutes: number } => {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return { hours: 0, minutes: 0 };
  const totalMinutes = Math.floor(totalMs / 60_000);
  return { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 };
};

/** Week-over-week change for the personal-progress card. */
export interface ReadingDelta {
  /**
   * Percentage change vs last week, rounded to an integer (e.g. `25` = +25%).
   * `null` when there's no baseline to compare against (`prevMs <= 0`), so the
   * UI can show "新增" / a first-week badge instead of a divide-by-zero "∞%".
   */
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
}

/**
 * Compare this-week vs last-week active reading ms for the personal-progress
 * signal. Pure so it's unit-tested in isolation and reused by the page.
 *
 *  - `prevMs <= 0`        => `{ pct: null, direction: 'up' }` when there's any
 *                            time this week (genuine new activity, no baseline),
 *                            else `{ pct: null, direction: 'flat' }`.
 *  - equal totals         => `{ pct: 0, direction: 'flat' }`.
 *  - otherwise            => signed integer pct + up/down direction.
 */
export const formatDelta = (thisMs: number, prevMs: number): ReadingDelta => {
  const cur = Number.isFinite(thisMs) && thisMs > 0 ? thisMs : 0;
  const prev = Number.isFinite(prevMs) && prevMs > 0 ? prevMs : 0;
  if (prev <= 0) {
    return { pct: null, direction: cur > 0 ? 'up' : 'flat' };
  }
  if (cur === prev) {
    return { pct: 0, direction: 'flat' };
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  return { pct, direction: cur > prev ? 'up' : 'down' };
};

const LEADERBOARD_ENDPOINT = () => getAPIBaseUrl() + '/reading-leaderboard';

/**
 * Fetch a leaderboard board from the API. Mirrors the Bearer-token auth style
 * of `reportReadingSession` (libs/readingSession.ts). Throws on a non-2xx /
 * missing token so the page can render an error state.
 */
export const fetchLeaderboard = async (
  period: LeaderboardPeriod,
  scope: LeaderboardScope = 'all',
  department?: string,
): Promise<LeaderboardResponse> => {
  const token = await getAccessToken();
  if (!token) throw new Error('Not authenticated');

  const params = new URLSearchParams({ period, scope });
  if (scope === 'dept' && department) {
    params.set('department', department);
  }
  const url = `${LEADERBOARD_ENDPOINT()}?${params.toString()}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    8000,
  );
  if (!res.ok) {
    throw new Error(`Leaderboard request failed: ${res.status}`);
  }
  return (await res.json()) as LeaderboardResponse;
};
