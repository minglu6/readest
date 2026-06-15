-- Migration 013: Add ocr_jobs queue table for server-side PDF OCR.
-- Part of task `06-15-pdf-ocr-searchable` (PR1, foundation only).
--
-- The client flags a scanned PDF on upload; `/api/storage/upload` inserts a
-- row here (dormant in PR1, wired in PR2). A worker (PR2) polls this table,
-- OCRs the source file, uploads a searchable copy, and flips the row to
-- `done`/`failed`. The worker writes ONLY this table + the new object — it
-- never touches books/configs/notes; the client polls `ocr_jobs` and creates
-- the book itself once a job is `done`.
--
-- Conventions follow migration 012 (post-SSO), NOT the stale schema.sql:
--   * `user_id` is TEXT (a Sungrow userNo), not uuid; no auth.users FK.
--   * Service-role-only. RLS is ENABLED so anon/authenticated get
--     default-deny (no matching policy = deny). Every API route uses the
--     service-role connection, which bypasses RLS.
--   * `updated_at` is maintained by the application layer (this stack has no
--     update triggers, by design — see migration 012); do NOT add a trigger.
--
-- Like 001..012 this runs once on a FRESH docker-volume Postgres via the
-- init-scripts mount in compose.yaml (alphabetical order, after the base
-- schema and earlier migrations). There is no production data to preserve.

CREATE TABLE IF NOT EXISTS public.ocr_jobs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  -- Original scanned file's hash. Same key space as files.book_hash /
  -- books.book_hash; upload.ts passes the client's `bookHash` straight
  -- through. Same file uploaded twice → same book_hash → natural de-dupe.
  book_hash text NOT NULL,
  -- Object key the source file was uploaded to (`<userNo>/Readest/Books/...`).
  src_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  -- Filled by the worker once OCR succeeds: the new searchable file's object
  -- key + content hash, and whether a TOC/outline was produced.
  result_key text NULL,
  result_hash text NULL,
  has_toc boolean NULL,
  error text NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ocr_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT ocr_jobs_status_check
    CHECK (status IN ('pending', 'processing', 'done', 'failed'))
);

-- Worker claim path: scan by status.
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_status
  ON public.ocr_jobs (status);
-- Client poll path + de-dupe lookup: a user's jobs for a given book.
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_user_id_book_hash
  ON public.ocr_jobs (user_id, book_hash);

-- Default-deny for anon/authenticated; the app uses the service role which
-- bypasses RLS. Mirrors the post-SSO posture of every other business table.
ALTER TABLE public.ocr_jobs ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.ocr_jobs TO service_role;

-- Refresh PostgREST's schema cache so the new table is queryable immediately
-- without restarting the `rest` container (avoids the recurring
-- "Could not find the 'X' ... in the schema cache" failure).
NOTIFY pgrst, 'reload schema';
