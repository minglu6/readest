/**
 * P3 admin→Supabase fan-out push trigger.
 *
 * The admin app's POST `/api/admin/books` (upload) and PUT
 * `/api/admin/books/:id` (metadata update) routes call this helper after the
 * admin DB write succeeds. The aim is to fan out the change to Supabase
 * within seconds — without making the HTTP response wait on Supabase latency.
 *
 * Fire-and-forget semantics:
 *
 *   - `runSyncTick({ bookId })` is started but NOT awaited.
 *   - Any rejection is caught and logged via `console.error`; it MUST NOT
 *     propagate so the response handler can return immediately and so that
 *     a Supabase outage doesn't show up as a 500 to the admin user.
 *   - The `void` operator silences the no-floating-promise lint while making
 *     the intent (fire-and-forget) explicit at the call site of `runSyncTick`.
 *
 * Idempotency / safety: the worker (`runSyncTick`) is idempotent — it skips
 * pairs that already exist in `sync_log` and owns `sync_dlq` retries. Calling
 * this helper repeatedly (e.g. on every PUT, even no-op metadata edits) is
 * safe and cheap.
 */

import { runSyncTick } from '@/libs/syncWorker';

/**
 * Fire-and-forget `runSyncTick` for the given book id.
 *
 * Returns synchronously (void) — the underlying worker runs in the background
 * and any failure is logged but never surfaced to the caller. Use after the
 * admin DB write commits in POST/PUT book mutation handlers so the user-side
 * Supabase rows materialise without waiting for the next cron tick.
 */
export function triggerSyncTickAsync(bookId: string): void {
  void runSyncTick({ bookId }).catch((err) => {
    console.error('[syncTrigger] runSyncTick failed for bookId=', bookId, err);
  });
}
