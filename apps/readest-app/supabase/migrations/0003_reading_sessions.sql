-- 0003_reading_sessions.sql
--
-- Adds the `reading_sessions` table that backs the reading-timer + reading-time
-- leaderboard feature (Epic C of task `06-02-platform-uplift`, slices C1/C2).
--
-- Purpose
--   The reader front-end accumulates "active reading time" per open-book
--   session (`useReadingTimer`) and POSTs each finished/periodic session to
--   `/api/reading-sessions`. Each row is one contiguous reading session for
--   one user + one book. The C3 leaderboard later aggregates `duration_ms`
--   per user (weekly via `started_at >= now() - 7d` + all-time).
--
-- Notes
--   * `user_id` is the canonical data-ownership key (matches `Identity.userNo`,
--     same column convention as books / book_configs / book_notes). It is
--     `text` (not a uuid / FK) because Sungrow SSO `userNo` is an opaque
--     string and this fork does NOT use Supabase auth.uid().
--   * `book_hash` is the partial-md5 file hash (same value as books.book_hash);
--     `meta_hash` is the metadata hash used to aggregate book versions.
--   * `duration_ms` is bigint — accumulated ACTIVE milliseconds (idle time is
--     excluded by the client's activity detection). The API clamps a single
--     session to a sane upper bound (24h) as an anti-abuse measure.
--   * `started_at` / `ended_at` bracket the wall-clock session window.
--   * `pages_read` is an optional best-effort page delta for the session.
--   * `deleted_at` mirrors the soft-delete convention of the synced tables.
--
-- The route writes via `SUPABASE_SERVICE_ROLE_KEY` (bypasses RLS), so we
-- intentionally do NOT add a row-level security policy — callers are
-- server-side only (parallels 0001_user_registry.sql / the sync tables).

CREATE TABLE IF NOT EXISTS reading_sessions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     text NOT NULL,
  book_hash   text NOT NULL,
  meta_hash   text,
  duration_ms bigint NOT NULL,
  started_at  timestamptz NOT NULL,
  ended_at    timestamptz,
  pages_read  int,
  created_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);

-- Leaderboard aggregation scans by user + recent window (weekly board) and
-- the all-time board groups by user_id; (user_id, started_at desc) covers both
-- the per-user range scan and ordering.
CREATE INDEX IF NOT EXISTS reading_sessions_user_started_idx
  ON reading_sessions (user_id, started_at DESC);
