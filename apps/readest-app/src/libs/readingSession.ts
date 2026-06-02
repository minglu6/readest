import { getAPIBaseUrl } from '@/services/environment';
import { getAccessToken } from '@/utils/access';
import { fetchWithTimeout } from '@/utils/fetch';

/**
 * Reading-timer + session-reporting shared logic (Epic C1/C2).
 *
 * The pure helpers here (`isActive`, `clampDurationMs`) are unit-tested in
 * isolation and reused by both the client hook (`useReadingTimer`) and the
 * server route (`/api/reading-sessions`) so the activity / anti-abuse rules
 * stay in one place.
 */

/** Timer tick interval — how often we wake up to accumulate active time. */
export const TIMER_TICK_MS = 10_000;

/**
 * Idle threshold. If the gap since the last relocate / interaction exceeds
 * this, the reader is considered AFK and the tick does NOT accumulate time.
 */
export const IDLE_THRESHOLD_MS = 5 * 60 * 1000;

/**
 * Minimum accumulated active time before a session is worth reporting. Avoids
 * spamming the backend with sub-second "opened then immediately closed" rows.
 */
export const MIN_REPORT_MS = 5_000;

/**
 * Hard upper bound for a single reported session (anti-abuse). The client
 * never legitimately accumulates this much in one continuous session; the
 * server clamps to this value as defence-in-depth.
 */
export const MAX_SESSION_MS = 24 * 60 * 60 * 1000;

/**
 * Active iff the time since the last activity is under the idle threshold.
 * Pure so the tick logic can be unit-tested without timers.
 */
export const isActive = (
  now: number,
  lastActivityAt: number,
  idleThresholdMs: number = IDLE_THRESHOLD_MS,
): boolean => now - lastActivityAt < idleThresholdMs;

/**
 * Clamp a reported duration into `[0, maxMs]`. Non-finite / negative inputs
 * collapse to 0. Used by the server route to reject inflated client values.
 */
export const clampDurationMs = (durationMs: number, maxMs: number = MAX_SESSION_MS): number => {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.min(durationMs, maxMs);
};

export interface ReadingSessionPayload {
  bookHash: string;
  metaHash?: string;
  durationMs: number;
  startedAt: number;
  endedAt: number;
  pagesRead?: number;
}

const READING_SESSIONS_ENDPOINT = () => getAPIBaseUrl() + '/reading-sessions';

/**
 * Report a finished (or periodic) reading session to the backend. Mirrors the
 * Bearer-token auth style of `SyncClient` (libs/sync.ts). Returns true on a
 * 2xx; never throws so the caller (unmount / beforeunload) can fire-and-forget.
 */
export const reportReadingSession = async (payload: ReadingSessionPayload): Promise<boolean> => {
  try {
    const token = await getAccessToken();
    if (!token) return false;

    const res = await fetchWithTimeout(
      READING_SESSIONS_ENDPOINT(),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          book_hash: payload.bookHash,
          meta_hash: payload.metaHash,
          duration_ms: payload.durationMs,
          started_at: new Date(payload.startedAt).toISOString(),
          ended_at: new Date(payload.endedAt).toISOString(),
          pages_read: payload.pagesRead,
        }),
      },
      8000,
    );
    return res.ok;
  } catch (err) {
    console.warn('[reading-session] report failed', err);
    return false;
  }
};
