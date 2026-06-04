/**
 * Tests for `useCollectionFollows` — the followed-collections data hook
 * (task `06-04-user-booklists`, slice 1).
 *
 * Covers the initial load into a Set, the optimistic toggle (immediate local
 * flip), rollback on a failed API call, and `reload`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

const fetchFollowsMock = vi.fn();
const followCollectionMock = vi.fn();
const unfollowCollectionMock = vi.fn();
vi.mock('@/libs/collectionFollows', async () => {
  const actual = await vi.importActual<typeof import('@/libs/collectionFollows')>(
    '@/libs/collectionFollows',
  );
  return {
    ...actual,
    fetchFollows: () => fetchFollowsMock(),
    followCollection: (name: string) => followCollectionMock(name),
    unfollowCollection: (name: string) => unfollowCollectionMock(name),
  };
});

import { useCollectionFollows } from '@/app/library/hooks/useCollectionFollows';

beforeEach(() => {
  fetchFollowsMock.mockReset();
  followCollectionMock.mockReset();
  unfollowCollectionMock.mockReset();
  fetchFollowsMock.mockResolvedValue([]);
  followCollectionMock.mockResolvedValue(true);
  unfollowCollectionMock.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
});

describe('useCollectionFollows', () => {
  it('loads the initial follow set on mount', async () => {
    fetchFollowsMock.mockResolvedValueOnce(['A', 'B']);
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(result.current.followedNames.size).toBe(2));
    expect(result.current.isFollowed('A')).toBe(true);
    expect(result.current.isFollowed('B')).toBe(true);
    expect(result.current.isFollowed('C')).toBe(false);
  });

  it('starts with an empty set (SSR-safe; no token => fetch returns [])', async () => {
    const { result } = renderHook(() => useCollectionFollows());
    expect(result.current.followedNames.size).toBe(0);
    await waitFor(() => expect(fetchFollowsMock).toHaveBeenCalled());
    expect(result.current.followedNames.size).toBe(0);
  });

  it('optimistically follows then calls the API', async () => {
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(fetchFollowsMock).toHaveBeenCalled());

    await act(async () => {
      await result.current.toggleFollow('Editor Picks');
    });
    expect(result.current.isFollowed('Editor Picks')).toBe(true);
    expect(followCollectionMock).toHaveBeenCalledWith('Editor Picks');
    expect(unfollowCollectionMock).not.toHaveBeenCalled();
  });

  it('optimistically unfollows an already-followed collection', async () => {
    fetchFollowsMock.mockResolvedValueOnce(['A']);
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(result.current.isFollowed('A')).toBe(true));

    await act(async () => {
      await result.current.toggleFollow('A');
    });
    expect(result.current.isFollowed('A')).toBe(false);
    expect(unfollowCollectionMock).toHaveBeenCalledWith('A');
  });

  it('rolls back the optimistic follow when the API call fails', async () => {
    followCollectionMock.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(fetchFollowsMock).toHaveBeenCalled());

    await act(async () => {
      const ok = await result.current.toggleFollow('Flaky');
      expect(ok).toBe(false);
    });
    // Failed follow rolls back to not-followed.
    expect(result.current.isFollowed('Flaky')).toBe(false);
  });

  it('rolls back a failed unfollow back to followed', async () => {
    fetchFollowsMock.mockResolvedValueOnce(['A']);
    unfollowCollectionMock.mockResolvedValueOnce(false);
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(result.current.isFollowed('A')).toBe(true));

    await act(async () => {
      await result.current.toggleFollow('A');
    });
    expect(result.current.isFollowed('A')).toBe(true);
  });

  it('ignores a blank name', async () => {
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(fetchFollowsMock).toHaveBeenCalled());
    await act(async () => {
      const ok = await result.current.toggleFollow('   ');
      expect(ok).toBe(false);
    });
    expect(followCollectionMock).not.toHaveBeenCalled();
  });

  it('re-fetches the follow set on reload', async () => {
    fetchFollowsMock.mockResolvedValueOnce(['A']);
    const { result } = renderHook(() => useCollectionFollows());
    await waitFor(() => expect(result.current.isFollowed('A')).toBe(true));

    fetchFollowsMock.mockResolvedValueOnce(['A', 'B']);
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.isFollowed('B')).toBe(true));
    expect(fetchFollowsMock).toHaveBeenCalledTimes(2);
  });
});
