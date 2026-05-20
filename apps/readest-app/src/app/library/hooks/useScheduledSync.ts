import { useEffect, useRef } from 'react';

/**
 * Cadence for the periodic pull when the tab stays visible for a long
 * time. Ten minutes is a balance between "freshness" and "not
 * hammering the sync endpoint when an admin re-uploads in a tight
 * loop". Change with PRD update only.
 */
const SYNC_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Debounce window. Two distinct triggers (e.g. a `visibilitychange` and
 * a fired `setInterval` landing in the same second) collapse into a
 * single pull so we don't issue redundant requests when the user
 * returns to a tab right as the interval fires.
 */
const SYNC_DEBOUNCE_MS = 60 * 1000;

/**
 * Schedules library pulls on two cadences:
 *
 * 1. **Visibility change** — when the tab becomes visible (user switches
 *    back to it), trigger a pull. Catches "I came back from another tab
 *    after an admin uploaded a book".
 * 2. **setInterval** — every 10 minutes, pull. Catches the
 *    long-running-visible-tab case where the visibility listener never
 *    fires.
 *
 * Both share a 60s debounce so they never fire on top of each other.
 *
 * Pass `null` when no user is signed in to skip wiring listeners
 * entirely (the underlying `pullLibrary` is a no-op without a user, but
 * we still don't want to occupy a `setInterval` slot).
 *
 * Identity-stability note: the effect intentionally **does not** depend
 * on the `pullLibrary` callback identity. Callers typically pass an
 * inline arrow (`() => pullLibrary()`) that changes every render — if
 * the effect re-ran on that, we would unregister + re-register the
 * `visibilitychange` listener and tear down + recreate the
 * `setInterval` on every render of the host component, which would
 * defeat the interval (it would never reach 10 minutes) and burn a
 * userland call per render. Instead we store the latest callback in a
 * ref and the effect runs **once on mount** keyed only on
 * `pullLibrary === null` (the "do nothing" vs "wire listeners" branch).
 */
export const useScheduledSync = (pullLibrary: (() => void) | null) => {
  const lastTriggerRef = useRef(0);
  const callbackRef = useRef(pullLibrary);
  callbackRef.current = pullLibrary;

  // Only the null/non-null distinction matters for wiring listeners —
  // see the identity-stability note above. Two truthy callbacks read as
  // the same `enabled` value so the effect doesn't re-run on identity
  // churn.
  const enabled = pullLibrary !== null;

  useEffect(() => {
    if (!enabled) return;

    const trigger = () => {
      const now = Date.now();
      if (now - lastTriggerRef.current < SYNC_DEBOUNCE_MS) return;
      lastTriggerRef.current = now;
      callbackRef.current?.();
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') trigger();
    };

    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(trigger, SYNC_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [enabled]);
};

export default useScheduledSync;
