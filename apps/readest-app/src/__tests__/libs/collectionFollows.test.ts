/**
 * Unit tests for the followed-collections client helpers in
 * `src/libs/collectionFollows.ts` (task `06-04-user-booklists`, slice 1).
 *
 * These helpers wrap `/api/user/collection-follows` and must NEVER throw:
 * `fetchFollows` returns `[]` and the mutating helpers return `false` on a
 * missing token / non-ok / network failure so the optimistic UI can roll back.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fetchFollows, followCollection, unfollowCollection } from '@/libs/collectionFollows';

const getAccessTokenMock = vi.fn();
vi.mock('@/utils/access', async () => {
  const actual = await vi.importActual<typeof import('@/utils/access')>('@/utils/access');
  return { ...actual, getAccessToken: () => getAccessTokenMock() };
});

vi.mock('@/services/environment', async () => {
  const actual =
    await vi.importActual<typeof import('@/services/environment')>('@/services/environment');
  return { ...actual, getAPIBaseUrl: () => '/api' };
});

const originalFetch = globalThis.fetch;

beforeEach(() => {
  getAccessTokenMock.mockReset();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('fetchFollows', () => {
  test('returns [] when there is no token (no fetch fired)', async () => {
    getAccessTokenMock.mockResolvedValueOnce(null);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    expect(await fetchFollows()).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('GETs the endpoint with the bearer token and returns the follows', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ follows: ['A', 'B'] }), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    expect(await fetchFollows()).toEqual(['A', 'B']);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/user/collection-follows');
    expect(init?.method).toBe('GET');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer tok-123');
  });

  test('drops non-string / empty entries from the payload', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    globalThis.fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ follows: ['A', '', 2, null, 'B'] }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await fetchFollows()).toEqual(['A', 'B']);
  });

  test('returns [] when follows is not an array', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ follows: 'nope' }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await fetchFollows()).toEqual([]);
  });

  test('returns [] on a non-ok response', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    expect(await fetchFollows()).toEqual([]);
  });

  test('returns [] (never throws) on a network error', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await fetchFollows()).toEqual([]);
    warn.mockRestore();
  });
});

describe('followCollection / unfollowCollection', () => {
  test('returns false without a token (no fetch fired)', async () => {
    getAccessTokenMock.mockResolvedValue(null);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    expect(await followCollection('A')).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns false for a blank name without fetching', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    expect(await followCollection('   ')).toBe(false);
    expect(getAccessTokenMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('POSTs a trimmed name + bearer token and returns true on 2xx', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    expect(await followCollection('  Editor Picks  ')).toBe(true);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/user/collection-follows');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(init?.body as string)).toEqual({ collection_name: 'Editor Picks' });
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer tok-123');
  });

  test('unfollowCollection issues a DELETE and returns true on 2xx', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    expect(await unfollowCollection('A')).toBe(true);
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(init?.method).toBe('DELETE');
  });

  test('returns false on a non-ok response', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    expect(await followCollection('A')).toBe(false);
  });

  test('returns false (never throws) on a network error', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await unfollowCollection('A')).toBe(false);
    warn.mockRestore();
  });
});
