/**
 * Tests for `POST /api/admin/sync-tick` — P2 cron endpoint.
 *
 * Strategy: stub out `runSyncTick` so the route can be exercised without
 * spinning up Drizzle / Supabase. Each test sets / unsets `CRON_SECRET` to
 * cover the env-not-configured branch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/libs/syncWorker', () => ({
  runSyncTick: vi.fn(),
}));

import { runSyncTick } from '@/libs/syncWorker';
import { POST } from '@/app/api/admin/sync-tick/route';

const runSyncTickMock = vi.mocked(runSyncTick);

// Minimal NextRequest-compatible builder. The route only reads `headers.get`
// so a plain Request shim works; we cast at the call site to satisfy the
// route's `NextRequest` parameter type.
function makeReq(init: { headers?: Record<string, string> } = {}): Request {
  return new Request('http://localhost/api/admin/sync-tick', {
    method: 'POST',
    headers: new Headers(init.headers ?? {}),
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

describe('POST /api/admin/sync-tick', () => {
  it('A. returns 500 when CRON_SECRET env is not configured', async () => {
    const res = await POST(makeReq() as unknown as Parameters<typeof POST>[0]);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toMatch(/CRON_SECRET/);
    expect(runSyncTickMock).not.toHaveBeenCalled();
  });

  it('B. returns 401 when bearer token is missing or wrong', async () => {
    process.env['CRON_SECRET'] = 'right-secret';

    // missing entirely
    const res1 = await POST(makeReq() as unknown as Parameters<typeof POST>[0]);
    expect(res1.status).toBe(401);

    // wrong token
    const res2 = await POST(
      makeReq({ headers: { authorization: 'Bearer wrong-secret' } }) as unknown as Parameters<
        typeof POST
      >[0],
    );
    expect(res2.status).toBe(401);

    // right scheme, no value
    const res3 = await POST(
      makeReq({ headers: { authorization: 'Bearer' } }) as unknown as Parameters<typeof POST>[0],
    );
    expect(res3.status).toBe(401);

    expect(runSyncTickMock).not.toHaveBeenCalled();
  });

  it('C. returns 200 + metrics on the happy path', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    runSyncTickMock.mockResolvedValueOnce({
      fannedOut: 3,
      succeeded: 2,
      failed: 1,
      dlqEntries: 1,
      dlqRetries: 0,
    });

    const res = await POST(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof POST
      >[0],
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; metrics: { succeeded: number } };
    expect(body.ok).toBe(true);
    expect(body.metrics.succeeded).toBe(2);
    expect(runSyncTickMock).toHaveBeenCalledTimes(1);
  });

  it('D. returns 500 with error body when runSyncTick throws', async () => {
    process.env['CRON_SECRET'] = 'right-secret';
    runSyncTickMock.mockRejectedValueOnce(new Error('supabase exploded'));

    const res = await POST(
      makeReq({ headers: { authorization: 'Bearer right-secret' } }) as unknown as Parameters<
        typeof POST
      >[0],
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain('supabase exploded');
  });
});
