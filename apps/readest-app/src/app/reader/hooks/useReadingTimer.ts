import { useEffect, useRef } from 'react';
import { useReaderStore } from '@/store/readerStore';
import { useBookDataStore } from '@/store/bookDataStore';
import {
  IDLE_THRESHOLD_MS,
  MIN_REPORT_MS,
  TIMER_TICK_MS,
  isActive,
  reportReadingSession,
} from '@/libs/readingSession';

/**
 * Reading timer (Epic C1).
 *
 * Lifecycle, per open-book view (keyed by `bookKey`):
 *   - On mount (view inited): start a session in readerStore
 *     (startedAt=now, accumulatedMs=0, lastActivityAt=now).
 *   - Every ~TIMER_TICK_MS: if the reader is still ACTIVE (gap since last
 *     relocate/interaction < IDLE_THRESHOLD_MS) add the tick interval to
 *     accumulatedMs; otherwise pause (don't accumulate).
 *   - On relocate / page turn / interaction the host bumps lastActivityAt via
 *     `touchReadingActivity` (wired from FoliateViewer's relocate handler).
 *   - On unmount / beforeunload / book switch: settle the session and report
 *     it (only when accumulatedMs ≥ MIN_REPORT_MS) via /api/reading-sessions.
 *
 * The accumulation / activity rules live in `@/libs/readingSession` so they
 * are unit-tested without React or timers.
 */
export const useReadingTimer = (bookKey: string) => {
  const { getViewState, startReadingSession, accumulateReadingTime, clearReadingSession } =
    useReaderStore();
  const { getBookData } = useBookDataStore();

  // Whether this hook has reported the current session yet (so unmount and
  // beforeunload don't double-report the same session).
  const reportedRef = useRef(false);

  // The view becomes `inited` after FoliateViewer opens the book; gate the
  // session start on that so we only count time once content is actually shown.
  const inited = getViewState(bookKey)?.inited ?? false;

  useEffect(() => {
    if (!inited) return;

    reportedRef.current = false;
    startReadingSession(bookKey);

    let lastTickAt = Date.now();
    const interval = setInterval(() => {
      const now = Date.now();
      const session = useReaderStore.getState().getReadingSession(bookKey);
      const delta = now - lastTickAt;
      lastTickAt = now;
      if (!session) return;
      // Only accumulate when the user has been active recently. The delta is
      // the real elapsed wall-clock since the last tick (robust to throttled
      // background timers), not a hard-coded TIMER_TICK_MS.
      if (isActive(now, session.lastActivityAt, IDLE_THRESHOLD_MS)) {
        accumulateReadingTime(bookKey, delta, now);
      }
    }, TIMER_TICK_MS);

    const settleAndReport = () => {
      if (reportedRef.current) return;
      const session = useReaderStore.getState().getReadingSession(bookKey);
      if (!session) return;
      // Fold in the active time elapsed since the last tick before reporting.
      const now = Date.now();
      const tail = isActive(now, session.lastActivityAt, IDLE_THRESHOLD_MS) ? now - lastTickAt : 0;
      const totalMs = session.accumulatedMs + Math.max(0, tail);
      if (totalMs < MIN_REPORT_MS) {
        reportedRef.current = true;
        return;
      }
      reportedRef.current = true;
      const book = getBookData(bookKey)?.book;
      void reportReadingSession({
        bookHash: book?.hash ?? bookKey.split('-')[0]!,
        metaHash: book?.metaHash,
        durationMs: totalMs,
        startedAt: session.startedAt,
        endedAt: now,
      });
    };

    window.addEventListener('beforeunload', settleAndReport);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', settleAndReport);
      settleAndReport();
      clearReadingSession(bookKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey, inited]);
};
