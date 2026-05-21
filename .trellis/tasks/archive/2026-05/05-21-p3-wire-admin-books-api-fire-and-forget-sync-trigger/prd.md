# P3: Wire admin books API fire-and-forget sync trigger

## Goal

Phase 3 of admin→Supabase books sync (plan B): make `POST /api/admin/books` (upload) and `PATCH /api/admin/books/:id` (update) trigger `runSyncTick({ bookId })` immediately after the admin DB write, fire-and-forget. P2 already gave us the worker; P3 wires the push trigger so users see new/updated books within seconds instead of waiting for the cron tick.

## Discovered constraints

- `apps/readest-admin/src/app/api/admin/books/route.ts:57-165` POST handler:
  - Auth via `resolveUserFromRequest`
  - File hash via `sha256Hex`
  - `createBookIfNew(db, ...)` returns `{ created: boolean, book: BookWithMetadata }`
  - Writes audit_log
  - Returns NextResponse.json with book data
- `apps/readest-admin/src/app/api/admin/books/[id]/route.ts` PATCH handler:
  - Same auth pattern
  - Drizzle update on books + book_metadata via `updateBook` (libs/books.ts:143)
  - Returns updated book

- P2 `runSyncTick(opts?: { bookId?: string })` — already supports `bookId` filter

## Requirements

1. Helper `apps/readest-admin/src/libs/syncTrigger.ts`:

   ```ts
   /**
    * Fire-and-forget runSyncTick for the given bookId.
    * Errors are logged but NEVER propagated to the caller — response must not
    * wait on Supabase fan-out latency.
    */
   export function triggerSyncTickAsync(bookId: string): void;
   ```

   Implementation: `void runSyncTick({ bookId }).catch((err) => console.error('[syncTrigger] runSyncTick failed', err))`.

2. Wire POST `/api/admin/books`:
   - After audit_log write succeeds + before response, call `triggerSyncTickAsync(result.book.id)`
   - Only on `created === true` OR if returned book just had metadata changed (dedupe upload re-uses existing book — still want to fan-out in case earlier sync didn't reach all users; safer to always trigger on POST 200/201)

3. Wire PATCH `/api/admin/books/:id`:
   - After update succeeds + before response, call `triggerSyncTickAsync(bookId)`
   - Triggers re-fan-out (P2 worker is idempotent + skips already-synced pairs, so this is safe even when patch was a no-op book-metadata change)

4. Unit tests:
   - syncTrigger.ts: doesn't throw on runSyncTick failure (mock runSyncTick to reject; assert no throw + console.error called)
   - POST route: after successful upload, syncTrigger module's function is called with the new book id; the route response still returns 201 even if syncTrigger logs an error (mock to reject)
   - PATCH route: same — after successful patch, syncTrigger called with bookId; response not blocked

5. Quality gates: lint / typecheck / tests green.

## Acceptance Criteria

- [ ] AC-1 `triggerSyncTickAsync(bookId)` helper exists + fail-safe
- [ ] AC-2 POST /api/admin/books calls helper after successful creation
- [ ] AC-3 PATCH /api/admin/books/:id calls helper after successful update
- [ ] AC-4 syncTrigger failure does NOT change POST/PATCH response status
- [ ] AC-5 unit tests cover helper + POST + PATCH integration with mocked syncTrigger
- [ ] AC-6 lint/typecheck/tests green; admin test count grows by ≥3

## Definition of Done

- AC all pass
- Main session reviews diff but no live integration test needed (P2 already proved cron path; P3 just calls the same worker function with a bookId)

## Out of Scope

- Cron deployment config (P5)
- Delete propagation (P4 — DELETE /api/admin/books/:id needs separate handling because sync_log/sync_dlq FK cascades take care of admin side but Supabase rows need explicit deletion)
- Concurrency control (multiple POST flooding sync) — P5 monitoring

## Technical Approach

`syncTrigger.ts`:

```ts
import { runSyncTick } from '@/libs/syncWorker';

export function triggerSyncTickAsync(bookId: string): void {
  void runSyncTick({ bookId }).catch((err) => {
    console.error('[syncTrigger] runSyncTick failed for bookId=', bookId, err);
  });
}
```

POST handler (`apps/readest-admin/src/app/api/admin/books/route.ts`): in the success branch right before `return NextResponse.json(...)`, add `triggerSyncTickAsync(result.book.id);`.

PATCH handler (`apps/readest-admin/src/app/api/admin/books/[id]/route.ts`): in the success branch right before the return, add `triggerSyncTickAsync(bookId);`.

Tests use `vi.mock('@/libs/syncTrigger', () => ({ triggerSyncTickAsync: vi.fn() }))` for route tests; `vi.mock('@/libs/syncWorker', ...)` for the helper's own test.

## Technical Notes

- The void operator is critical — without it, lint might complain about a floating promise.
- The `.catch` is critical — without it, an unhandled rejection might crash the Node process in production.
- `runSyncTick` worst-case latency: a few seconds for 100 books × 100 users; for a single bookId trigger it's <500ms typically (1 book × N users). Fire-and-forget means HTTP response returns instantly regardless.
