-- 0005_reading_leaderboard_dept.sql
--
-- Enterprise-intranet risk mitigation for the reading-time leaderboard (P0 of
-- the competitive-systems research: #6 排行榜隐私改造 + #14 隐私护栏). The
-- decision (2026-06-04) is that the board stays 全站实名/强制上榜 (NO opt-out,
-- NO anonymous mode), so the mitigation is three server-side capabilities only:
--
--   1) 每日封顶防刷 (anti-grind daily cap) — TTS / idle-keepalive can inflate a
--      single day's time; we cap each (user, calendar-day) bucket before summing
--      across days, for EVERY board (global + per-department) so the rules match.
--   2) 部门/小组相对榜 (department-relative board) — a within-department RANK()
--      so mid/low-ranked employees on the global board still have a reachable
--      Top-N inside their own team (Top-N de-motivation research).
--   3) 本周 vs 上周个人对比 (this-week / last-week self compare) — a personal-
--      progress signal that doesn't expose the viewer to anyone else.
--
-- This migration ONLY creates/replaces functions (no data changes). It is safe
-- to run repeatedly. Conventions mirror 0004: LANGUAGE sql STABLE, SECURITY
-- INVOKER, called server-side via the service-role client (this fork does NOT
-- use RLS). Window boundaries (`p_since`, the weekly-compare cutoffs) are passed
-- in from Node (mirrors `periodSince`) — these functions never call `now()`, so
-- they stay deterministic + unit-testable from the route layer.
--
-- Capped-aggregation pattern (shared by every function below)
--   Naively `SUM(duration_ms)` over the window lets one runaway day dominate.
--   Instead we first sum per (user_id, calendar-day) via
--   `date_trunc('day', started_at)`, clamp that daily total to DAILY_CAP_MS with
--   LEAST(...), then sum the capped daily totals across the window. `books_count`
--   stays a plain windowed COUNT(DISTINCT book_hash) (book breadth isn't a
--   grind vector, so it isn't capped).
--
--   DAILY_CAP_MS = 28800000 = 8h. Rationale: a generous full-workday ceiling —
--   real readers rarely exceed it, but it blunts 24h-of-TTS / left-running-
--   overnight inflation. Tune here if the policy changes; it is inlined as a
--   literal in each function (sql STABLE functions can't reference a shared
--   constant, so keep these in sync if you change the value).


-- ---------------------------------------------------------------------------
-- Global Top-N board (CREATE OR REPLACE of the 0004 signature) — now capped.
-- `p_since IS NULL` => all-time; otherwise weekly/window.
-- ---------------------------------------------------------------------------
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
  WITH daily AS (
    -- Per (user, calendar-day) active-ms, clamped to the daily cap (8h).
    SELECT
      rs.user_id,
      LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id, date_trunc('day', rs.started_at)
  ),
  agg AS (
    SELECT capped.user_id, SUM(capped.day_ms) AS total_ms
    FROM daily capped
    GROUP BY capped.user_id
  ),
  books AS (
    -- Book breadth is a separate windowed count (not capped).
    SELECT rs.user_id, COUNT(DISTINCT rs.book_hash) AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  )
  SELECT
    agg.user_id,
    agg.total_ms,
    COALESCE(books.books_count, 0) AS books_count,
    ur.user_code,
    RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
  FROM agg
  LEFT JOIN books ON books.user_id = agg.user_id
  LEFT JOIN user_registry ur ON ur.user_no = agg.user_id
  ORDER BY agg.total_ms DESC
  LIMIT GREATEST(p_limit, 0);
$$;

-- ---------------------------------------------------------------------------
-- Global single-user rank (CREATE OR REPLACE of the 0004 signature) — capped.
-- Returns one row (or zero rows when the user has no qualifying sessions).
-- ---------------------------------------------------------------------------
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
  WITH daily AS (
    SELECT
      rs.user_id,
      LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id, date_trunc('day', rs.started_at)
  ),
  agg AS (
    SELECT capped.user_id, SUM(capped.day_ms) AS total_ms
    FROM daily capped
    GROUP BY capped.user_id
  ),
  books AS (
    SELECT rs.user_id, COUNT(DISTINCT rs.book_hash) AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  ),
  ranked AS (
    SELECT
      agg.user_id,
      agg.total_ms,
      COALESCE(books.books_count, 0) AS books_count,
      RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
    FROM agg
    LEFT JOIN books ON books.user_id = agg.user_id
  )
  SELECT ranked.user_id, ranked.total_ms, ranked.books_count, ranked.rank
  FROM ranked
  WHERE ranked.user_id = p_user_id;
$$;

-- ---------------------------------------------------------------------------
-- Department-relative Top-N board. Identical capped aggregation, but restricted
-- to users whose `user_registry.departments` contains `p_department`, and the
-- RANK() is computed WITHIN that department subset (INNER JOIN drops users with
-- no registry row / no matching department).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reading_leaderboard_dept(
  p_department text,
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
  WITH daily AS (
    SELECT
      rs.user_id,
      LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id, date_trunc('day', rs.started_at)
  ),
  agg AS (
    SELECT capped.user_id, SUM(capped.day_ms) AS total_ms
    FROM daily capped
    GROUP BY capped.user_id
  ),
  books AS (
    SELECT rs.user_id, COUNT(DISTINCT rs.book_hash) AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  ),
  dept AS (
    -- Restrict to this department, then RANK() within the subset.
    SELECT
      agg.user_id,
      agg.total_ms,
      COALESCE(books.books_count, 0) AS books_count,
      ur.user_code,
      RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
    FROM agg
    INNER JOIN user_registry ur ON ur.user_no = agg.user_id
    LEFT JOIN books ON books.user_id = agg.user_id
    WHERE p_department = ANY(ur.departments)
  )
  SELECT dept.user_id, dept.total_ms, dept.books_count, dept.user_code, dept.rank
  FROM dept
  ORDER BY dept.total_ms DESC
  LIMIT GREATEST(p_limit, 0);
$$;

-- ---------------------------------------------------------------------------
-- Department-relative single-user rank. Same department restriction; returns
-- the viewer's within-department total + RANK() even when below the dept Top-N.
-- Zero rows when the viewer isn't in `p_department` or has no sessions.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reading_user_rank_dept(
  p_user_id text,
  p_department text,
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
  WITH daily AS (
    SELECT
      rs.user_id,
      LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id, date_trunc('day', rs.started_at)
  ),
  agg AS (
    SELECT capped.user_id, SUM(capped.day_ms) AS total_ms
    FROM daily capped
    GROUP BY capped.user_id
  ),
  books AS (
    SELECT rs.user_id, COUNT(DISTINCT rs.book_hash) AS books_count
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND (p_since IS NULL OR rs.started_at >= p_since)
    GROUP BY rs.user_id
  ),
  ranked AS (
    SELECT
      agg.user_id,
      agg.total_ms,
      COALESCE(books.books_count, 0) AS books_count,
      RANK() OVER (ORDER BY agg.total_ms DESC) AS rank
    FROM agg
    INNER JOIN user_registry ur ON ur.user_no = agg.user_id
    LEFT JOIN books ON books.user_id = agg.user_id
    WHERE p_department = ANY(ur.departments)
  )
  SELECT ranked.user_id, ranked.total_ms, ranked.books_count, ranked.rank
  FROM ranked
  WHERE ranked.user_id = p_user_id;
$$;

-- ---------------------------------------------------------------------------
-- This-week vs last-week personal compare. Two capped windowed sums for one
-- user: this = [p_this_since, now), prev = [p_prev_since, p_this_since). The
-- caller passes p_this_since = now-7d and p_prev_since = now-14d (WEEK_WINDOW_MS
-- twice). Always returns exactly one row (0 for a window with no sessions) so
-- the route can read it unconditionally.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reading_user_weekly_compare(
  p_user_id text,
  p_this_since timestamptz,
  p_prev_since timestamptz
)
RETURNS TABLE (
  this_week_ms bigint,
  prev_week_ms bigint
)
LANGUAGE sql
STABLE
AS $$
  WITH this_daily AS (
    SELECT LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND rs.user_id = p_user_id
      AND rs.started_at >= p_this_since
    GROUP BY date_trunc('day', rs.started_at)
  ),
  prev_daily AS (
    SELECT LEAST(SUM(rs.duration_ms), 28800000::bigint) AS day_ms
    FROM reading_sessions rs
    WHERE rs.deleted_at IS NULL
      AND rs.user_id = p_user_id
      AND rs.started_at >= p_prev_since
      AND rs.started_at < p_this_since
    GROUP BY date_trunc('day', rs.started_at)
  )
  SELECT
    COALESCE((SELECT SUM(day_ms) FROM this_daily), 0)::bigint AS this_week_ms,
    COALESCE((SELECT SUM(day_ms) FROM prev_daily), 0)::bigint AS prev_week_ms;
$$;
