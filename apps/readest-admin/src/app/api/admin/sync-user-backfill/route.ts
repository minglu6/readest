/**
 * `POST /api/admin/sync-user-backfill`
 *
 * P4 cross-app endpoint — fired from readest-app's
 * `POST /api/user/registry` after a fresh user's `user_registry` row is
 * upserted. Triggers `runUserBackfillSync` so the user's library
 * materialises immediately instead of waiting up to 60s for the next cron
 * tick. Protected by `Authorization: Bearer ${CRON_SECRET}` because the
 * caller is a server-side trigger, not an interactive admin.
 *
 * The body is JSON: `{ userNo: string }`. The endpoint is intentionally
 * narrow — no batching, no per-book filters — and is safe to call
 * repeatedly (`runUserBackfillSync` is idempotent via `sync_log`).
 *
 * Returns:
 *   - 200 `{ ok: true, metrics: BackfillMetrics }`     — success
 *   - 400 `{ error: 'Missing userNo' }`                — bad body
 *   - 401 `{ error: 'Unauthorized' }`                  — missing/wrong bearer
 *   - 500 `{ error: 'CRON_SECRET not configured' }`    — env not set
 *   - 500 `{ ok: false, error }`                       — worker threw
 */
import { NextResponse, type NextRequest } from 'next/server';
import { runUserBackfillSync } from '@/libs/syncWorker';

export const runtime = 'nodejs';

export async function POST(req: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret) {
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  }
  const auth = req.headers.get('authorization') ?? '';
  if (auth !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { userNo?: string } | null;
  if (!body?.userNo) {
    return NextResponse.json({ error: 'Missing userNo' }, { status: 400 });
  }
  try {
    const metrics = await runUserBackfillSync(body.userNo);
    return NextResponse.json({ ok: true, metrics });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[sync-user-backfill] failed for userNo=', body.userNo, err);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
