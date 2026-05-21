-- 0001_user_registry.sql
--
-- Adds the `user_registry` table used by the sync-worker fan-out (proposal
-- task: `05-21-add-user-registry-table-and-self-report-endpoint`).
--
-- Purpose
--   readest-app users self-report identity here on first sync per session
--   via POST /api/user/registry. P2 worker then reads this table to know
--   which users are active + which departments to fan out new books to.
--
-- Notes
--   * `user_no` is the canonical primary key (matches `Identity.userNo`,
--     i.e. the iSungrow SSO `userNo` claim).
--   * `departments` is text[] (nullable). NULL is treated as "unknown /
--     not yet backfilled" by the P2 worker; `{'*'}` is the company-wide
--     wildcard (mirrors `mock-users.ts` semantics).
--   * `first_seen_at` / `last_seen_at` give the worker a cheap activity
--     heuristic without joining auth logs.
--   * GIN index on `departments` is required for the P2 worker's
--     `departments && ARRAY['HR']`-style fan-out queries to stay fast as
--     the user table grows.
--
-- The route writes via `SUPABASE_SERVICE_ROLE_KEY` (bypasses RLS), so we
-- intentionally do NOT add a row-level security policy in P1 — callers
-- are server-side only.

CREATE TABLE IF NOT EXISTS user_registry (
  user_no       text PRIMARY KEY,
  user_code     text NOT NULL,
  departments   text[],
  locale        text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_registry_departments_gin
  ON user_registry USING GIN (departments);
