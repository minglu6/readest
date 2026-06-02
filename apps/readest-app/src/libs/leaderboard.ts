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

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  entries: LeaderboardEntry[];
  /** `null` when the viewer has no qualifying sessions in this window. */
  self: LeaderboardSelf | null;
}

/** Coerce an arbitrary query param into a valid period (defaults to `week`). */
export const parsePeriod = (value: unknown): LeaderboardPeriod =>
  value === 'all' ? 'all' : 'week';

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

const LEADERBOARD_ENDPOINT = () => getAPIBaseUrl() + '/reading-leaderboard';

/**
 * Fetch a leaderboard board from the API. Mirrors the Bearer-token auth style
 * of `reportReadingSession` (libs/readingSession.ts). Throws on a non-2xx /
 * missing token so the page can render an error state.
 */
export const fetchLeaderboard = async (period: LeaderboardPeriod): Promise<LeaderboardResponse> => {
  const token = await getAccessToken();
  if (!token) throw new Error('Not authenticated');

  const url = `${LEADERBOARD_ENDPOINT()}?period=${period}`;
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
