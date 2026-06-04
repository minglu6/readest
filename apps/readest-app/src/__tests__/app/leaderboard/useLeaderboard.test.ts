/**
 * Tests for `useLeaderboard` — the leaderboard data hook.
 *
 * Covers the P0 scope/department additions: changing scope or department
 * triggers a re-fetch with the right args, the global board ignores a stale
 * department, and the previous board stays visible while a new one loads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';

import type { LeaderboardResponse } from '@/libs/leaderboard';

const fetchLeaderboardMock = vi.fn();
vi.mock('@/libs/leaderboard', async () => {
  const actual = await vi.importActual<typeof import('@/libs/leaderboard')>('@/libs/leaderboard');
  return { ...actual, fetchLeaderboard: (...args: unknown[]) => fetchLeaderboardMock(...args) };
});

import { useLeaderboard } from '@/app/leaderboard/hooks/useLeaderboard';

const makeResponse = (overrides: Partial<LeaderboardResponse> = {}): LeaderboardResponse => ({
  period: 'week',
  scope: 'all',
  department: null,
  availableDepartments: [],
  entries: [],
  self: null,
  selfCompare: { thisWeekMs: 0, prevWeekMs: 0 },
  ...overrides,
});

afterEach(() => {
  cleanup();
  fetchLeaderboardMock.mockReset();
});

describe('useLeaderboard', () => {
  beforeEach(() => {
    fetchLeaderboardMock.mockResolvedValue(makeResponse());
  });

  it('defaults to scope=all and passes no department through', async () => {
    const { result } = renderHook(() => useLeaderboard('week'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchLeaderboardMock).toHaveBeenCalledWith('week', 'all', undefined);
  });

  it('re-fetches when scope flips to dept', async () => {
    const { result, rerender } = renderHook(
      ({ scope }: { scope: 'all' | 'dept' }) => useLeaderboard('week', scope),
      { initialProps: { scope: 'all' as 'all' | 'dept' } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchLeaderboardMock).toHaveBeenCalledTimes(1);

    rerender({ scope: 'dept' });
    await waitFor(() => expect(fetchLeaderboardMock).toHaveBeenCalledTimes(2));
    expect(fetchLeaderboardMock).toHaveBeenLastCalledWith('week', 'dept', undefined);
  });

  it('re-fetches with the department only on the dept board', async () => {
    const { result, rerender } = renderHook(
      ({ department }: { department: string | undefined }) =>
        useLeaderboard('week', 'dept', department),
      { initialProps: { department: undefined as string | undefined } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    rerender({ department: 'ENG' });
    await waitFor(() =>
      expect(fetchLeaderboardMock).toHaveBeenLastCalledWith('week', 'dept', 'ENG'),
    );
  });

  it('drops a stale department when scope is the global board', async () => {
    renderHook(() => useLeaderboard('week', 'all', 'ENG'));
    // Global board ignores the department to keep the request canonical.
    await waitFor(() =>
      expect(fetchLeaderboardMock).toHaveBeenCalledWith('week', 'all', undefined),
    );
  });

  it('keeps the previous board visible while the next one loads', async () => {
    let resolveSecond: ((value: LeaderboardResponse) => void) | undefined;
    fetchLeaderboardMock.mockResolvedValueOnce(
      makeResponse({ entries: [{ rank: 1, userId: 'a', name: 'A', totalMs: 100, booksCount: 1 }] }),
    );
    fetchLeaderboardMock.mockImplementationOnce(
      () => new Promise<LeaderboardResponse>((res) => (resolveSecond = res)),
    );

    const { result, rerender } = renderHook(
      ({ scope }: { scope: 'all' | 'dept' }) => useLeaderboard('week', scope),
      { initialProps: { scope: 'all' as 'all' | 'dept' } },
    );
    await waitFor(() => expect(result.current.data?.entries.length).toBe(1));

    rerender({ scope: 'dept' });
    // While the dept board loads, the old data is still present.
    await waitFor(() => expect(result.current.loading).toBe(true));
    expect(result.current.data?.entries.length).toBe(1);

    resolveSecond?.(makeResponse({ scope: 'dept', entries: [] }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data?.scope).toBe('dept');
  });

  it('surfaces an error without throwing', async () => {
    fetchLeaderboardMock.mockReset();
    fetchLeaderboardMock.mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useLeaderboard('week'));
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.loading).toBe(false);
    warn.mockRestore();
  });
});
