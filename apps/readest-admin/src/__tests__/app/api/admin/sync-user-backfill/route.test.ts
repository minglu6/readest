/**
 * Tests for `POST /api/admin/sync-user-backfill` — P4 cross-app endpoint.
 *
 * Stubs `runUserBackfillSync` so the route can be exercised without
 * spinning up Drizzle / Supabase. Mirrors the
 * `app/api/admin/sync-tick/route.test.ts` shape — same Bearer-secret model,
 * adds a body-validation case for the `{ userNo }` payload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/libs/syncWorker', () => ({
  runUserBackfillSync: vi.fn(),
}));

import { runUserBackfillSync } from '@/libs/syncWorker';
import { POST } from '@/app/api/admin/sync-user-backfill/route';

const runUserBackfillSyncMock = vi.mocked(runUserBackfillSync);

function makeReq(init: { headers?: Record<string, string>; body?: unknown } = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (init.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  return new Request('http://localhost/api/admin/sync-user-backfill', {
    method: 'POST',
    headers,
    body:
      init.body === undefined
        ? undefined
        : typeof init.body === 'string'
          ? init.body
          : JSON.stringify(init.body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env['CRON_SECRET'];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env['CRON_SECRET'];
});

describe('POST /api/admin/sync-user-backfill', () => {
  it('A. returns 500 when CRON_SECRET env is not configured', async () => {
    const res = await POST(
      makeReq({ body: { userNo: 'u1' } }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/CRON_SECRET/);
    expect(runUserBackfillSyncMock).not.toHaveBeenCalled();
  });

  it('B. returns 401 when bearer token is missing or wrong', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    const res1 = await POST(
      makeReq({ body: { userNo: 'u1' } }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res1.status).toBe(401);

    const res2 = await POST(
      makeReq({
        headers: { authorization: 'Bearer wrong-secret' },
        body: { userNo: 'u1' },
      }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res2.status).toBe(401);

    expect(runUserBackfillSyncMock).not.toHaveBeenCalled();
  });

  it('C. returns 400 when userNo is missing from body', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    // empty object
    const res1 = await POST(
      makeReq({
        headers: { authorization: 'Bearer right-secret' },
        body: {},
      }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res1.status).toBe(400);

    // non-JSON body (request.json() throws → null)
    const res2 = await POST(
      makeReq({
        headers: { authorization: 'Bearer right-secret', 'content-type': 'application/json' },
        body: 'not-json',
      }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res2.status).toBe(400);

    expect(runUserBackfillSyncMock).not.toHaveBeenCalled();
  });

  it('D. returns 200 + metrics on the happy path', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    runUserBackfillSyncMock.mockResolvedValueOnce({
      eligible: 4,
      backfilled: 3,
      skipped: 1,
      failed: 0,
    });

    const res = await POST(
      makeReq({
        headers: { authorization: 'Bearer right-secret' },
        body: { userNo: 'u-new' },
      }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; metrics: { backfilled: number } };
    expect(body.ok).toBe(true);
    expect(body.metrics.backfilled).toBe(3);
    expect(runUserBackfillSyncMock).toHaveBeenCalledTimes(1);
    expect(runUserBackfillSyncMock).toHaveBeenCalledWith('u-new');
  });

  it('E. returns 500 with error body when runUserBackfillSync throws', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    runUserBackfillSyncMock.mockRejectedValueOnce(new Error('supabase exploded'));

    const res = await POST(
      makeReq({
        headers: { authorization: 'Bearer right-secret' },
        body: { userNo: 'u-new' },
      }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('supabase exploded');
  });
});
