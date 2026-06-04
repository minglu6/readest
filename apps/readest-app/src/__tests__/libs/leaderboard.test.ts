/**
 * Unit tests for the pure leaderboard helpers in `src/libs/leaderboard.ts`
 * (Epic C3). Covers period -> cutoff resolution, limit clamping, the masked
 * userId fallback, and the duration formatting/splitting used by the page.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  LEADERBOARD_MAX_LIMIT,
  LEADERBOARD_TOP_N,
  WEEK_WINDOW_MS,
  clampLimit,
  fetchLeaderboard,
  formatDelta,
  formatReadingTime,
  maskUserId,
  parsePeriod,
  parseScope,
  periodSince,
  splitReadingTime,
} from '@/libs/leaderboard';

describe('parsePeriod', () => {
  test('returns "all" only for the exact "all" string', () => {
    expect(parsePeriod('all')).toBe('all');
  });

  test('defaults to "week" for anything else', () => {
    expect(parsePeriod('week')).toBe('week');
    expect(parsePeriod('')).toBe('week');
    expect(parsePeriod(null)).toBe('week');
    expect(parsePeriod(undefined)).toBe('week');
    expect(parsePeriod('ALL')).toBe('week');
  });
});

describe('parseScope', () => {
  test('returns "dept" only for the exact "dept" string', () => {
    expect(parseScope('dept')).toBe('dept');
  });

  test('defaults to "all" for anything else', () => {
    expect(parseScope('all')).toBe('all');
    expect(parseScope('')).toBe('all');
    expect(parseScope(null)).toBe('all');
    expect(parseScope(undefined)).toBe('all');
    expect(parseScope('DEPT')).toBe('all');
  });
});

describe('formatDelta', () => {
  test('no baseline (prev=0) with activity this week => pct null, up', () => {
    expect(formatDelta(3_600_000, 0)).toEqual({ pct: null, direction: 'up' });
  });

  test('no baseline and no activity => pct null, flat', () => {
    expect(formatDelta(0, 0)).toEqual({ pct: null, direction: 'flat' });
  });

  test('equal totals => 0%, flat', () => {
    expect(formatDelta(3_600_000, 3_600_000)).toEqual({ pct: 0, direction: 'flat' });
  });

  test('increase => positive rounded pct, up', () => {
    expect(formatDelta(5_000_000, 4_000_000)).toEqual({ pct: 25, direction: 'up' });
  });

  test('decrease => negative rounded pct, down', () => {
    expect(formatDelta(3_000_000, 4_000_000)).toEqual({ pct: -25, direction: 'down' });
  });

  test('non-finite / negative inputs are coerced to 0', () => {
    expect(formatDelta(NaN, 4_000_000)).toEqual({ pct: -100, direction: 'down' });
    expect(formatDelta(4_000_000, -5)).toEqual({ pct: null, direction: 'up' });
  });
});

describe('periodSince', () => {
  test('week resolves to now minus a 7-day window', () => {
    const now = 1_700_000_000_000;
    const since = periodSince('week', now);
    expect(since).not.toBeNull();
    expect(since!.getTime()).toBe(now - WEEK_WINDOW_MS);
  });

  test('all resolves to null (no lower bound)', () => {
    expect(periodSince('all', 1_700_000_000_000)).toBeNull();
  });
});

describe('clampLimit', () => {
  test('defaults to the top-N for missing / non-numeric / non-positive input', () => {
    expect(clampLimit(undefined)).toBe(LEADERBOARD_TOP_N);
    expect(clampLimit(null)).toBe(LEADERBOARD_TOP_N);
    expect(clampLimit('abc')).toBe(LEADERBOARD_TOP_N);
    expect(clampLimit(0)).toBe(LEADERBOARD_TOP_N);
    expect(clampLimit(-5)).toBe(LEADERBOARD_TOP_N);
  });

  test('passes through an in-range numeric / numeric-string value (truncated)', () => {
    expect(clampLimit(25)).toBe(25);
    expect(clampLimit('25')).toBe(25);
    expect(clampLimit(25.9)).toBe(25);
  });

  test('caps at the hard maximum (anti-abuse)', () => {
    expect(clampLimit(99_999)).toBe(LEADERBOARD_MAX_LIMIT);
    expect(clampLimit(LEADERBOARD_MAX_LIMIT + 1)).toBe(LEADERBOARD_MAX_LIMIT);
  });
});

describe('maskUserId', () => {
  test('keeps head + tail, masks the middle for long ids', () => {
    expect(maskUserId('mock-tester-001')).toBe('mo****01');
    expect(maskUserId('10041885')).toBe('10****85');
  });

  test('collapses short / empty ids to a fixed mask', () => {
    expect(maskUserId('')).toBe('****');
    expect(maskUserId('ab')).toBe('****');
    expect(maskUserId('abcd')).toBe('****');
  });
});

describe('formatReadingTime', () => {
  test('zero / negative / non-finite renders 0m', () => {
    expect(formatReadingTime(0)).toBe('0m');
    expect(formatReadingTime(-1)).toBe('0m');
    expect(formatReadingTime(NaN)).toBe('0m');
  });

  test('sub-minute renders <1m', () => {
    expect(formatReadingTime(30_000)).toBe('<1m');
    expect(formatReadingTime(59_999)).toBe('<1m');
  });

  test('minutes-only under an hour', () => {
    expect(formatReadingTime(60_000)).toBe('1m');
    expect(formatReadingTime(59 * 60_000)).toBe('59m');
  });

  test('hours + minutes, dropping a zero-minute tail', () => {
    expect(formatReadingTime(60 * 60_000)).toBe('1h');
    expect(formatReadingTime(90 * 60_000)).toBe('1h 30m');
    expect(formatReadingTime(125 * 60_000)).toBe('2h 5m');
  });
});

describe('splitReadingTime', () => {
  test('splits into integer hours + minutes', () => {
    expect(splitReadingTime(0)).toEqual({ hours: 0, minutes: 0 });
    expect(splitReadingTime(90 * 60_000)).toEqual({ hours: 1, minutes: 30 });
    expect(splitReadingTime(125 * 60_000)).toEqual({ hours: 2, minutes: 5 });
  });

  test('non-finite collapses to zeros', () => {
    expect(splitReadingTime(NaN)).toEqual({ hours: 0, minutes: 0 });
    expect(splitReadingTime(-5)).toEqual({ hours: 0, minutes: 0 });
  });
});

// ---------------------------------------------------------------------------
// fetchLeaderboard — Bearer-token GET; throws on missing token / non-ok.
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

describe('fetchLeaderboard', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    getAccessTokenMock.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  test('throws when there is no token', async () => {
    getAccessTokenMock.mockResolvedValueOnce(null);
    await expect(fetchLeaderboard('week')).rejects.toThrow('Not authenticated');
  });

  test('GETs the period-scoped URL with the bearer token and returns the body', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const payload = {
      period: 'week',
      scope: 'all',
      department: null,
      availableDepartments: [],
      entries: [],
      self: null,
      selfCompare: { thisWeekMs: 0, prevWeekMs: 0 },
    };
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(payload), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await fetchLeaderboard('week');
    expect(res).toEqual(payload);

    const [url, init] = fetchSpy.mock.calls[0]!;
    // Defaults to scope=all; no department param when not a dept board.
    expect(url).toBe('/api/reading-leaderboard?period=week&scope=all');
    expect(init?.method).toBe('GET');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer tok-123');
  });

  test('appends scope=dept + department for a department board', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    const payload = {
      period: 'week',
      scope: 'dept',
      department: 'ENG',
      availableDepartments: ['ENG'],
      entries: [],
      self: null,
      selfCompare: { thisWeekMs: 0, prevWeekMs: 0 },
    };
    const fetchSpy = vi.fn(
      async (_url: string, _init?: RequestInit) =>
        new Response(JSON.stringify(payload), { status: 200 }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    await fetchLeaderboard('week', 'dept', 'ENG');
    const [url] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('/api/reading-leaderboard?period=week&scope=dept&department=ENG');
  });

  test('throws on a non-ok response', async () => {
    getAccessTokenMock.mockResolvedValueOnce('tok-123');
    globalThis.fetch = vi.fn(
      async () => new Response(null, { status: 500 }),
    ) as unknown as typeof fetch;
    await expect(fetchLeaderboard('all')).rejects.toThrow('500');
  });
});
