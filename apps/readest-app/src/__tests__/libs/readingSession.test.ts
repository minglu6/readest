/**
 * Unit tests for the pure reading-timer / anti-abuse helpers in
 * `src/libs/readingSession.ts` (Epic C1/C2). These cover the activity-detection
 * accumulation rule and the server-side duration clamp without React or timers.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  IDLE_THRESHOLD_MS,
  MAX_SESSION_MS,
  clampDurationMs,
  isActive,
  reportReadingSession,
} from '@/libs/readingSession';

describe('isActive', () => {
  test('is active when the gap is under the idle threshold', () => {
    const now = 1_000_000;
    expect(isActive(now, now - 10_000)).toBe(true);
    expect(isActive(now, now)).toBe(true);
    expect(isActive(now, now - (IDLE_THRESHOLD_MS - 1))).toBe(true);
  });

  test('is idle once the gap reaches/exceeds the idle threshold', () => {
    const now = 1_000_000;
    expect(isActive(now, now - IDLE_THRESHOLD_MS)).toBe(false);
    expect(isActive(now, now - (IDLE_THRESHOLD_MS + 60_000))).toBe(false);
  });

  test('honours a custom idle threshold', () => {
    const now = 100_000;
    expect(isActive(now, now - 4_000, 5_000)).toBe(true);
    expect(isActive(now, now - 6_000, 5_000)).toBe(false);
  });
});

describe('clampDurationMs', () => {
  test('passes through a normal positive duration', () => {
    expect(clampDurationMs(42_000)).toBe(42_000);
  });

  test('clamps above the per-session maximum (anti-abuse)', () => {
    expect(clampDurationMs(MAX_SESSION_MS + 1)).toBe(MAX_SESSION_MS);
    expect(clampDurationMs(Number.MAX_SAFE_INTEGER)).toBe(MAX_SESSION_MS);
  });

  test('collapses zero / negative / non-finite to 0', () => {
    expect(clampDurationMs(0)).toBe(0);
    expect(clampDurationMs(-5)).toBe(0);
    expect(clampDurationMs(NaN)).toBe(0);
    // Infinity is not finite -> treated as bogus -> 0 (not clamped to max).
    expect(clampDurationMs(Infinity)).toBe(0);
  });

  test('honours a custom max', () => {
    expect(clampDurationMs(10_000, 5_000)).toBe(5_000);
    expect(clampDurationMs(3_000, 5_000)).toBe(3_000);
  });
});

// ---------------------------------------------------------------------------
// reportReadingSession — Bearer-token POST, never throws.
// ---------------------------------------------------------------------------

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

describe('reportReadingSession', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    getAccessTokenMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  test('returns false (and does not fetch) when there is no token', async () => {
    getAccessTokenMock.mockResolvedValueOnce(null);
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const ok = await reportReadingSession({
      bookHash: 'abc',
      durationMs: 10_000,
      startedAt: 0,
      endedAt: 10_000,
    });

    expect(ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('POSTs a snake_cased payload with the bearer token and returns true on ok', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response(null, { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const startedAt = 1_700_000_000_000;
    const endedAt = startedAt + 60_000;
    const ok = await reportReadingSession({
      bookHash: 'book-hash-1',
      metaHash: 'meta-hash-1',
      durationMs: 60_000,
      startedAt,
      endedAt,
      pagesRead: 4,
    });

    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/reading-sessions');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer tok-123');
    const sent = JSON.parse(init?.body as string);
    expect(sent).toMatchObject({
      book_hash: 'book-hash-1',
      meta_hash: 'meta-hash-1',
      duration_ms: 60_000,
      started_at: new Date(startedAt).toISOString(),
      ended_at: new Date(endedAt).toISOString(),
      pages_read: 4,
    });
  });

  test('returns false on a non-ok response and never throws on fetch rejection', async () => {
    getAccessTokenMock.mockResolvedValue('tok-123');

    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    expect(
      await reportReadingSession({
        bookHash: 'a',
        durationMs: 9_000,
        startedAt: 0,
        endedAt: 9_000,
      }),
    ).toBe(false);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    expect(
      await reportReadingSession({
        bookHash: 'a',
        durationMs: 9_000,
        startedAt: 0,
        endedAt: 9_000,
      }),
    ).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });
});
