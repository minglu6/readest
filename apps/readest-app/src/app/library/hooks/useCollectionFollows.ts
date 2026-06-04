import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFollows, followCollection, unfollowCollection } from '@/libs/collectionFollows';

interface UseCollectionFollowsResult {
  /** The collection names the user currently follows. */
  followedNames: Set<string>;
  /** Whether a given collection name is followed. */
  isFollowed: (name: string) => boolean;
  /**
   * Toggle a follow with an optimistic local update; rolls back if the API
   * call fails. Never throws. Returns the API success boolean for callers that
   * want to surface a toast.
   */
  toggleFollow: (name: string) => Promise<boolean>;
  /** Re-fetch the follow set from the server. */
  reload: () => void;
}

/**
 * Loads + mutates the user's followed admin collections (task
 * `06-04-user-booklists`, slice 1).
 *
 * Backed by `/api/user/collection-follows` via the `collectionFollows` lib.
 * `toggleFollow` updates the local `Set` immediately and rolls back on a failed
 * API call so the discovery star/rail stay responsive without waiting on the
 * round-trip. SSR-safe: the initial fetch runs inside `useEffect` (client only),
 * and the lib short-circuits to `[]` when there's no access token.
 *
 * A `followedRef` mirror tracks the live set so `toggleFollow` can read the
 * current membership synchronously (the functional `setState` updater can't be
 * relied on to run synchronously under React batching) and so a precise
 * rollback targets the pre-toggle membership.
 */
export const useCollectionFollows = (): UseCollectionFollowsResult => {
  const [followedNames, setFollowedNames] = useState<Set<string>>(() => new Set());
  const [reloadKey, setReloadKey] = useState(0);
  const followedRef = useRef<Set<string>>(followedNames);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Keep `followedNames` and its ref mirror in lockstep through one setter.
  const applyFollowed = useCallback((next: Set<string>) => {
    followedRef.current = next;
    setFollowedNames(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchFollows().then((names) => {
      if (cancelled) return;
      applyFollowed(new Set(names));
    });
    return () => {
      cancelled = true;
    };
  }, [reloadKey, applyFollowed]);

  const isFollowed = useCallback((name: string) => followedNames.has(name), [followedNames]);

  const toggleFollow = useCallback(
    async (name: string): Promise<boolean> => {
      const trimmed = name.trim();
      if (!trimmed) return false;

      const wasFollowed = followedRef.current.has(trimmed);

      // Optimistic flip from the live membership.
      const optimistic = new Set(followedRef.current);
      if (wasFollowed) {
        optimistic.delete(trimmed);
      } else {
        optimistic.add(trimmed);
      }
      applyFollowed(optimistic);

      const ok = wasFollowed ? await unfollowCollection(trimmed) : await followCollection(trimmed);

      if (!ok) {
        // Roll back to the pre-toggle membership (computed off the live set so a
        // concurrent toggle of a DIFFERENT name isn't clobbered).
        const rolledBack = new Set(followedRef.current);
        if (wasFollowed) {
          rolledBack.add(trimmed);
        } else {
          rolledBack.delete(trimmed);
        }
        applyFollowed(rolledBack);
      }

      return ok;
    },
    [applyFollowed],
  );

  return { followedNames, isFollowed, toggleFollow, reload };
};
