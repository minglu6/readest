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
 *   - Any rejection is caught and logged via `logSyncEvent('error', ...)`;
 *     it MUST NOT propagate so the response handler can return immediately
 *     and so that a Supabase outage doesn't show up as a 500 to the admin user.
 *   - The `void` operator silences the no-floating-promise lint while making
 *     the intent (fire-and-forget) explicit at the call site of `runSyncTick`.
 *
 * Idempotency / safety: the worker (`runSyncTick`) is idempotent — it skips
 * pairs that already exist in `sync_log` and owns `sync_dlq` retries. Calling
 * this helper repeatedly (e.g. on every PUT, even no-op metadata edits) is
 * safe and cheap.
 */

import { logSyncEvent } from '@/libs/syncLogger';
import {
  runBookDeletionSync,
  runCoverUrlPropagation,
  runDepartmentsChangeSync,
  runSyncTick,
} from '@/libs/syncWorker';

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
    logSyncEvent('error', 'triggerSyncTickFailed', {
      bookId,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * P4 — fire-and-forget Supabase tombstone after admin DELETE
 * `/api/admin/books/:id`.
 *
 * The underlying `runBookDeletionSync` SOFT-deletes the user-side Supabase rows
 * (sets `deleted_at`) rather than hard-deleting them, so the user-side `?since=`
 * incremental pull can deliver the deletion and readers drop the book locally.
 *
 * Capture the hash BEFORE `deleteBook` in the handler — the admin row is
 * hard-deleted and the hash can't be recovered after. We can't use book_id
 * here because Supabase keyed rows by `(user_id, book_hash)`, and by the
 * time this runs the admin row is gone for any `id`-based lookup.
 */
export function triggerSyncDeleteAsync(bookHash: string): void {
  void runBookDeletionSync(bookHash).catch((err) => {
    logSyncEvent('error', 'triggerDeleteFailed', {
      bookHash,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * P4 — fire-and-forget departments-change propagation after admin PUT
 * `/api/admin/books/:id` (with `departments` in the patch).
 *
 * The handler MUST capture `oldDepartments` BEFORE `updateBookMetadata`
 * runs, otherwise the diff sees `oldDepts === newDepts` and no users are
 * marked added/removed.
 */
export function triggerDepartmentsChangeAsync(
  bookId: string,
  oldDepts: string[] | null,
  newDepts: string[] | null,
): void {
  void runDepartmentsChangeSync(bookId, oldDepts, newDepts).catch((err) => {
    logSyncEvent('error', 'triggerDepartmentsChangeFailed', {
      bookId,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * Cover backfill (A2 follow-up) — fire-and-forget propagation of a freshly
 * written cover to the user-side Supabase `books` rows.
 *
 * Called by POST `/api/admin/books/:id/cover` AFTER the admin `coverKey` is
 * written. The underlying `runCoverUrlPropagation` issues a narrow,
 * single-column UPDATE (`cover_url` only) so it never disturbs per-user reading
 * state. Any failure is logged but never surfaced — the worst case is the user
 * keeps seeing the placeholder until the next cron tick.
 */
export function triggerCoverPropagationAsync(bookHash: string): void {
  void runCoverUrlPropagation(bookHash).catch((err) => {
    logSyncEvent('error', 'triggerCoverPropagationFailed', {
      bookHash,
      error: err instanceof Error ? err.message : String(err),
    });
  });
}

/**
 * Epic B (B2) — fire-and-forget trigger point for collection (书单) membership
 * / featured-flag changes.
 *
 * A book's collection membership and a collection's `isFeatured` flag both
 * change what the user-app should show (推荐书目 = featured collections + latest
 * uploads, plus per-collection browse). When the B3 Supabase fan-out lands,
 * the worker will recompute those projections here.
 *
 * For B2 this is a registered trigger POINT only: it logs the change so the
 * call sites are wired + observable, but does NOT yet push to Supabase (the
 * `collections` + `book_collections` Supabase tables don't exist until B3).
 * Keeping the signature stable now means B3 only has to swap the body for a
 * `runCollectionSync(...)` call — every call site already points here.
 *
 * `reason` is a short tag (`'created' | 'updated' | 'deleted' | 'membership'`)
 * so the B3 worker can scope its recompute; `bookIds` lists the affected
 * books when known (empty for collection-only metadata edits).
 */
export function triggerCollectionChangeAsync(
  reason: 'created' | 'updated' | 'deleted' | 'membership',
  details: { collectionId?: string; bookIds?: string[] } = {},
): void {
  // B3 placeholder: log only. Wrapped in try/catch so a logging failure can
  // never bubble into the admin HTTP response (same fire-and-forget contract
  // as the sync helpers above).
  try {
    logSyncEvent('info', 'collectionChangePending', {
      reason,
      collectionId: details.collectionId,
      bookCount: details.bookIds?.length ?? 0,
    });
  } catch {
    // Intentionally swallowed — see fire-and-forget contract above.
  }
}
