-- 0004_reading_leaderboard.sql
--
-- Adds the aggregation RPCs that back the reading-time leaderboard (Epic C of
-- task `06-02-platform-uplift`, slice C3). Both the weekly board (sessions in
-- the last 7 days) and the all-time board are served by the SAME functions,
-- parameterised by a `p_since` cutoff (`NULL` => all-time).
--
-- Why RPCs instead of a PostgREST `select=...sum()` query?
--   This Supabase deployment has aggregate functions disabled at the PostgREST
--   layer (`db-aggregates-enabled=false`), so `GROUP BY user_id` aggregation is
--   not expressible through the REST builder. A SQL function keeps the
--   `SUM(duration_ms)` GROUP BY in the database (one round-trip, indexed scan)
--   instead of streaming every session row to the Node route to fold by hand.
--
-- Why join `user_registry`?
--   The board is full-roster + real-name (decision: 全站实名). `user_registry`
--   is the only place a userNo -> display name (`user_code`) mapping exists in
--   this fork. We LEFT JOIN so users who have read but never hit
--   `POST /api/user/registry` (no registry row yet) still appear — the API then
--   falls back to a masked userId for the missing name.
--
-- Data model notes (parallels the rest of this fork):
--   * `user_id` is the canonical ownership key (text == Identity.userNo).
--   * `deleted_at IS NULL` enforces the soft-delete convention.
--   * `duration_ms` is bigint active-ms; the SUM is bigint too.
--   * The (user_id, started_at DESC) index from 0003 covers the windowed scan.
--
-- These functions are SECURITY INVOKER and only ever called by the server-side
-- route via the service-role client (this fork does NOT use RLS), mirroring the
-- access model of the sync / registry routes.

-- Top-N leaderboard. `p_since IS NULL` => all-time; otherwise weekly/window.
CREATE OR REPLACE FUNCTION reading_leaderboard(
  p_since timestamptz DEFAULT NULL,
  p_limit int DEFAULT 100
)
RETURNS TABLE (
  user_id      text,
  total_ms     bigint,
  books_count  bigint,
  user_code    text,
  rank         bigint
)
LANGUAGE sql
STABLE
AS $$
  WITH agg AS (
    SELECT
      rs.user_id,
      SUM(rs.duration_ms)                AS total_ms,
      COUNT(DISTINCT rs.book_hash)       AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  )
  SELECT
    agg.user_id,
    agg.total_ms,
    agg.books_count,
    ur.user_code,
    RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
  FROM agg
  LEFT JOIN user_registry ur ON ur.user_no = agg.user_id
  ORDER BY agg.total_ms DESC
  LIMIT GREATEST(p_limit, 0);
$$;

-- Single user's aggregate + dense-among-all rank, even when outside the Top-N.
-- Returns one row (or zero rows if the user has no qualifying sessions).
CREATE OR REPLACE FUNCTION reading_user_rank(
  p_user_id text,
  p_since timestamptz DEFAULT NULL
)
RETURNS TABLE (
  user_id      text,
  total_ms     bigint,
  books_count  bigint,
  rank         bigint
)
LANGUAGE sql
STABLE
AS $$
  WITH agg AS (
    SELECT
      rs.user_id,
      SUM(rs.duration_ms)          AS total_ms,
      COUNT(DISTINCT rs.book_hash) AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  ),
  ranked AS (
    SELECT
      agg.user_id,
      agg.total_ms,
      agg.books_count,
      RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
    FROM agg
  )
  SELECT ranked.user_id, ranked.total_ms, ranked.books_count, ranked.rank
  FROM ranked
  WHERE ranked.user_id = p_user_id;
$$;
