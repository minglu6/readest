import { useCallback, useEffect, useState } from 'react';
import {
  fetchLeaderboard,
  type LeaderboardPeriod,
  type LeaderboardResponse,
} from '@/libs/leaderboard';

interface UseLeaderboardResult {
  data: LeaderboardResponse | null;
  loading: boolean;
  error: boolean;
  reload: () => void;
}

/**
 * Fetches a leaderboard board for the given `period` and re-fetches when the
 * period (week/all) changes. Keeps the previous board visible while a new one
 * loads to avoid a flash of empty state on the tab switch — only the first load
 * shows the full-screen spinner.
 */
export const useLeaderboard = (period: LeaderboardPeriod): UseLeaderboardResult => {
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    fetchLeaderboard(period)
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
  }, [period, reloadKey]);

  return { data, loading, error, reload };
};
