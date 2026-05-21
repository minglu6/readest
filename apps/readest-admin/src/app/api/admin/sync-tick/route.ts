/**
 * `POST /api/admin/sync-tick`
 *
 * P2 cron endpoint — triggers `runSyncTick()` to fan out admin books to
 * Supabase. Protected by `Authorization: Bearer ${CRON_SECRET}` rather than
 * admin SSO because:
 *
 *   - Cron schedulers (Vercel Cron, Cloudflare Workers cron, GitHub Actions)
 *     don't have a user identity to attach.
 *   - The endpoint does no per-user work; it iterates the full admin roster
 *     server-side.
 *   - A 401 path is curl-testable without any DB / Supabase config (the
 *     PRD AC-7 / DoD bullet checks exactly that).
 *
 * Returns:
 *   - 200 `{ ok: true, metrics: TickMetrics }`         — successful tick
 *   - 401 `{ error: 'Unauthorized' }`                  — missing/wrong bearer
 *   - 500 `{ error: 'CRON_SECRET not configured' }`    — env not set
 *   - 500 `{ ok: false, error }`                       — worker threw
 */
import { NextResponse, type NextRequest } from 'next/server';
import { runSyncTick } from '@/libs/syncWorker';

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
  try {
    const metrics = await runSyncTick();
    return NextResponse.json({ ok: true, metrics });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[sync-tick] failed', err);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
