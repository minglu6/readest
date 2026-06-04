import { getAPIBaseUrl } from '@/services/environment';
import { getAccessToken } from '@/utils/access';
import { fetchWithTimeout } from '@/utils/fetch';

/**
 * Followed-collections client helpers (task `06-04-user-booklists`, slice 1).
 *
 * Thin wrappers over `/api/user/collection-follows`. Mirrors the Bearer-token
 * auth style of `reportReadingSession` (libs/readingSession.ts): each helper
 * resolves the access token via `getAccessToken`, calls the API with
 * `fetchWithTimeout`, and NEVER throws — `fetchFollows` returns `[]` and the
 * mutating helpers return `false` on any failure so the optimistic UI can roll
 * back without crashing the library page.
 */

const COLLECTION_FOLLOWS_ENDPOINT = () => getAPIBaseUrl() + '/user/collection-follows';

interface FollowsResponse {
  follows?: unknown;
}

const REQUEST_TIMEOUT_MS = 8000;

/**
 * Fetch the collection names the current user follows. Returns `[]` when there
 * is no token or on any network / parse failure (never throws).
 */
export const fetchFollows = async (): Promise<string[]> => {
  try {
    const token = await getAccessToken();
    if (!token) return [];

    const res = await fetchWithTimeout(
      COLLECTION_FOLLOWS_ENDPOINT(),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
      REQUEST_TIMEOUT_MS,
    );
    if (!res.ok) return [];

    const body = (await res.json()) as FollowsResponse;
    if (!Array.isArray(body.follows)) return [];
    return body.follows.filter(
      (name): name is string => typeof name === 'string' && name.length > 0,
    );
  } catch (err) {
    console.warn('[collection-follows] fetch failed', err);
    return [];
  }
};

const mutateFollow = async (
  method: 'POST' | 'DELETE',
  collectionName: string,
): Promise<boolean> => {
  const name = collectionName.trim();
  if (!name) return false;
  try {
    const token = await getAccessToken();
    if (!token) return false;

    const res = await fetchWithTimeout(
      COLLECTION_FOLLOWS_ENDPOINT(),
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ collection_name: name }),
      },
      REQUEST_TIMEOUT_MS,
    );
    return res.ok;
  } catch (err) {
    console.warn(`[collection-follows] ${method} failed`, err);
    return false;
  }
};

/** Follow a collection by name. Returns true on a 2xx; never throws. */
export const followCollection = (collectionName: string): Promise<boolean> =>
  mutateFollow('POST', collectionName);

/** Unfollow a collection by name. Returns true on a 2xx; never throws. */
export const unfollowCollection = (collectionName: string): Promise<boolean> =>
  mutateFollow('DELETE', collectionName);
