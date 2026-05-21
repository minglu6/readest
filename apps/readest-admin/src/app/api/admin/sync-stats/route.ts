/**
 * `GET /api/admin/sync-stats`
 *
 * P5 monitoring endpoint — read-only health snapshot of the admin → Supabase
 * fan-out worker. Protected by `Authorization: Bearer ${CRON_SECRET}` so the
 * same secret used by the cron scheduler can also be used by ops health
 * checks (no separate "monitoring user" concept needed at this scale).
 *
 * Returns:
 *
 *   - 200 — JSON snapshot:
 *     ```json
 *     {
 *       "ok": true,
 *       "now": "ISO timestamp",
 *       "syncLog": { "total": <int> },
 *       "syncDlq": {
 *         "total": <int>,
 *         "byRetryCount": { "1": <int>, "2": <int>, "3": <int> },
 *         "oldestCreatedAt": "ISO or null",
 *         "terminalCount": <int>   // retry_count >= 3 → human-only backlog
 *       },
 *       "lastTickMetrics": null    // reserved for future persisted tick history
 *     }
 *     ```
 *   - 401 `{ error: 'Unauthorized' }`                  — missing/wrong bearer
 *   - 500 `{ error: 'CRON_SECRET not configured' }`    — env not set
 *   - 500 `{ ok: false, error }`                       — DB threw
 *
 * Why this shape:
 *
 *   - `syncLog.total` is monotonic; flat-over-hours = cron not firing.
 *   - `syncDlq.byRetryCount` lets ops see whether failures are draining
 *     (most rows at low retry_count) or stuck (clustered at 3).
 *   - `terminalCount` is the alert KPI — see `docs/CRON.md` for thresholds.
 *   - `lastTickMetrics` is intentionally `null` in P5; a future enhancement
 *     can populate it from a persisted `sync_metrics_history` table without
 *     breaking the JSON contract.
 */
import { sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { getDb } from '@/db/client';
import { syncDlq, syncLog } from '@/db/schema';

export const runtime = 'nodejs';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  const auth = req.headers.get('authorization') ?? '';
  if (auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { db } = getDb();
    // sync_log total — one COUNT(*) is cheap even at six-figure rows.
    const syncLogCountRows = await db.select({ count: sql<number>`count(*)::int` }).from(syncLog);
    const syncLogTotal = syncLogCountRows[0]?.count ?? 0;

    // sync_dlq detail — pulling retry_count + created_at lets us build the
    // histogram and oldest-age stats in one trip without three separate
    // aggregate queries. Demo scale only; if the DLQ grows beyond a few
    // thousand rows this should switch to a server-side GROUP BY.
    const dlqRows = await db
      .select({ retryCount: syncDlq.retryCount, createdAt: syncDlq.createdAt })
      .from(syncDlq);

    const byRetryCount: Record<string, number> = {};
    let oldestCreatedAt: string | null = null;
    let terminalCount = 0;
    for (const r of dlqRows) {
      const key = String(r.retryCount);
      byRetryCount[key] = (byRetryCount[key] ?? 0) + 1;
      if (r.retryCount >= 3) terminalCount++;
      const ts = r.createdAt.toISOString();
      if (!oldestCreatedAt || ts < oldestCreatedAt) oldestCreatedAt = ts;
    }

    return NextResponse.json({
      ok: true,
      now: new Date().toISOString(),
      syncLog: { total: syncLogTotal },
      syncDlq: {
        total: dlqRows.length,
        byRetryCount,
        oldestCreatedAt,
        terminalCount,
      },
      lastTickMetrics: null,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
