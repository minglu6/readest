-- P2 sync worker — fan-out from admin Postgres `books` to Supabase `books` table.
--
-- The worker (`libs/syncWorker.ts → runSyncTick`) reads admin books +
-- Supabase `user_registry` (P1), computes `(book, user)` pairs by
-- department visibility, and upserts a row per pair into Supabase
-- `books` (so the user-app sync can pull it). To make the worker
-- idempotent + survive transient failures we introduce two tables:
--
--   - `sync_log`   — one row per successfully fanned-out `(book, user)`
--     pair. PK `(book_id, user_no)`. Worker skips pairs already in this
--     table so subsequent ticks are no-ops once steady state is reached.
--
--   - `sync_dlq`   — dead-letter queue for pairs that failed to fan out
--     (Supabase upsert error / network glitch). Worker retries the row
--     up to `retry_count = 3` with a 60s cooldown via `last_retry_at`.
--     On retry success the dlq row is deleted + the pair is logged in
--     `sync_log`.
--
-- Both tables FK to `books.id ON DELETE CASCADE` so a book delete in admin
-- cleans up its sync state automatically.

CREATE TABLE IF NOT EXISTS "sync_log" (
  "book_id" uuid NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
  "user_no" text NOT NULL,
  "synced_at" timestamptz NOT NULL DEFAULT now(),
  "status" text NOT NULL DEFAULT 'ok',
  PRIMARY KEY ("book_id", "user_no")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_log_book_id_idx" ON "sync_log" ("book_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_log_user_no_idx" ON "sync_log" ("user_no");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sync_dlq" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "book_id" uuid NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
  "user_no" text NOT NULL,
  "error" text NOT NULL,
  "retry_count" integer NOT NULL DEFAULT 0,
  "last_retry_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sync_dlq_book_user_idx" ON "sync_dlq" ("book_id", "user_no");
