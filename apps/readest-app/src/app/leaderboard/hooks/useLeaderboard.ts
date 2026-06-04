import { useCallback, useEffect, useState } from 'react';
import {
  fetchLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardResponse,
  type LeaderboardScope,
} from '@/libs/leaderboard';

interface UseLeaderboardResult {
  data: LeaderboardResponse | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
}

/**
 * Fetches a leaderboard board for the given `period` / `scope` / `department`
 * and re-fetches whenever any of them changes. Keeps the previous board visible
 * while a new one loads to avoid a flash of empty state on a tab/scope switch —
 * only the first load shows the full-screen spinner.
 *
 * `department` is only meaningful when `scope === 'dept'`; it's ignored by the
 * API for the global board, so passing it through harmlessly is fine.
 */
export const useLeaderboard = (
  period: LeaderboardPeriod,
  scope: LeaderboardScope = 'all',
  department?: string,
): UseLeaderboardResult => {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    fetchLeaderboard(period, scope, scope === 'dept' ? department : undefined)
      .then((res) => {
        if (cancelled) return;
        setData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        console.warn('[leaderboard] fetch failed', err);
        setError(true);
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [period, scope, department, reloadKey]);

  return { data, loading, error, reload };
};
