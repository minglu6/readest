/**
 * Tests for `GET /api/admin/sync-stats` — P5 read-only monitoring endpoint.
 *
 * Auth/contract coverage:
 *
 *   A. No CRON_SECRET env  → 500 (`CRON_SECRET not configured`)
 *   B. Missing / wrong bearer → 401 (`Unauthorized`)
 *   C. Valid bearer + populated DB → 200 with full snapshot:
 *        * 2 sync_log rows  → syncLog.total === 2
 *        * 3 sync_dlq rows (retry_count 1, 2, 3) → byRetryCount + terminalCount=1
 *        * oldestCreatedAt picks the earliest createdAt ISO across all DLQ rows
 *   D. Valid bearer + empty DB → 200 with all zero/null defaults
 *   E. DB throws → 500 with error body
 *
 * Strategy: hand-rolled chainable Drizzle stub — same shape as the sync-tick
 * route test fixtures, kept inline so each test can queue per-call results.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/db/client', () => ({
  getDb: vi.fn(),
}));

import { getDb } from '@/db/client';
import { GET } from '@/app/api/admin/sync-stats/route';

const getDbMock = vi.mocked(getDb);

// ---- Drizzle chainable mock --------------------------------------------------

function makeChainable(resolveTo: unknown): unknown {
  const obj: Record<string, unknown> = {};
  const methods = ['select', 'from', 'where', 'leftJoin', 'limit', 'orderBy'];
  for (const m of methods) {
    obj[m] = () => obj;
  }
  obj['then'] = (onFulfilled: (v: unknown) => unknown) =>
    Promise.resolve(resolveTo).then(onFulfilled);
  return obj;
}

/**
 * Build a db stub that returns `selectQueue[i]` for the i-th `db.select(...)` chain.
 * The route runs exactly two selects in order: (1) sync_log count, (2) sync_dlq rows.
 */
function makeDb(selectQueue: unknown[]): unknown {
  const queue = [...selectQueue];
  return {
    select: () => makeChainable(queue.length > 0 ? queue.shift() : []),
  };
}

function makeReq(init: { headers?: Record<string, string> } = {}): Request {
  return new Request('http://localhost/api/admin/sync-stats', {
    method: 'GET',
    headers: new Headers(init.headers ?? {}),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env['CRON_SECRET'];
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env['CRON_SECRET'];
});

describe('GET /api/admin/sync-stats', () => {
  it('A. returns 500 when CRON_SECRET env is not configured', async () => {
    const res = await GET(makeReq() as unknown as Parameters<typeof GET>[0]);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/CRON_SECRET/);
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('B. returns 401 when bearer token is missing or wrong', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    // missing entirely
    const res1 = await GET(makeReq() as unknown as Parameters<typeof GET>[0]);
    expect(res1.status).toBe(401);

    // wrong token
    const res2 = await GET(
      makeReq({ headers: { authorization: 'Bearer wrong-secret' } }) as unknown as Parameters<
        typeof GET
      >[0],
    );
    expect(res2.status).toBe(401);

    // right scheme, no value
    const res3 = await GET(
      makeReq({ headers: { authorization: 'Bearer' } }) as unknown as Parameters<typeof GET>[0],
    );
    expect(res3.status).toBe(401);

    expect(getDbMock).not.toHaveBeenCalled();
  });

  it('C. returns 200 with full snapshot when DB has 2 sync_log + 3 sync_dlq rows', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    const old = new Date('2026-05-20T08:00:00.000Z');
    const mid = new Date('2026-05-20T12:00:00.000Z');
    const newest = new Date('2026-05-21T10:00:00.000Z');
    const db = makeDb([
      // 1. sync_log count
      [{ count: 2 }],
      // 2. sync_dlq rows: one each at retry_count 1 / 2 / 3
      [
        { retryCount: 1, createdAt: mid },
        { retryCount: 2, createdAt: newest },
        { retryCount: 3, createdAt: old },
      ],
    ]);
    getDbMock.mockReturnValue({ db } as unknown as ReturnType<typeof getDb>);

    const res = await GET(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof GET
      >[0],
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      now: string;
      syncLog: { total: number };
      syncDlq: {
        total: number;
        byRetryCount: Record<string, number>;
        oldestCreatedAt: string | null;
        terminalCount: number;
      };
      lastTickMetrics: unknown;
    };

    expect(body.ok).toBe(true);
    expect(typeof body.now).toBe('string');
    expect(Number.isFinite(Date.parse(body.now))).toBe(true);
    expect(body.syncLog.total).toBe(2);
    expect(body.syncDlq.total).toBe(3);
    expect(body.syncDlq.byRetryCount).toEqual({ '1': 1, '2': 1, '3': 1 });
    expect(body.syncDlq.terminalCount).toBe(1); // only the retry_count=3 row
    expect(body.syncDlq.oldestCreatedAt).toBe(old.toISOString());
    expect(body.lastTickMetrics).toBeNull();
  });

  it('D. returns 200 with all-zero / null defaults when DB is empty', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    const db = makeDb([
      [{ count: 0 }],
      [], // no DLQ rows
    ]);
    getDbMock.mockReturnValue({ db } as unknown as ReturnType<typeof getDb>);

    const res = await GET(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof GET
      >[0],
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      syncLog: { total: number };
      syncDlq: {
        total: number;
        byRetryCount: Record<string, number>;
        oldestCreatedAt: string | null;
        terminalCount: number;
      };
      lastTickMetrics: unknown;
    };
    expect(body.ok).toBe(true);
    expect(body.syncLog.total).toBe(0);
    expect(body.syncDlq.total).toBe(0);
    expect(body.syncDlq.byRetryCount).toEqual({});
    expect(body.syncDlq.oldestCreatedAt).toBeNull();
    expect(body.syncDlq.terminalCount).toBe(0);
    expect(body.lastTickMetrics).toBeNull();
  });

  it('E. returns 500 with error body when getDb throws', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    getDbMock.mockImplementation(() => {
      throw new Error('db pool exhausted');
    });

    const res = await GET(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof GET
      >[0],
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('db pool exhausted');
  });
});
