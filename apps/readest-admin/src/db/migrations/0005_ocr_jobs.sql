-- Admin-side OCR queue + book OCR publish gate.
--
-- Scanned PDFs uploaded via the admin console enqueue a row here. The
-- ocr-worker (OCR_MODE=admin) claims jobs, runs ocrmypdf + best-effort TOC,
-- then calls POST /api/admin/ocr/promote which replaces the book file in
-- place and triggers sync. Until OCR completes (or an operator bypasses),
-- runSyncTick skips the book so users never see the unscanned original.

ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "ocr_status" text;
-- null       = no OCR needed (digital PDF / non-PDF)
-- queued     = waiting for worker
-- processing = worker claimed
-- failed     = retries exhausted; stay unpublished until retry/bypass
-- completed  = OCR done; sync eligible
-- bypassed   = operator force-published the original scan

ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "has_toc" boolean;

CREATE TABLE IF NOT EXISTS "ocr_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "book_id" uuid NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
  "src_key" text NOT NULL,
  "status" text NOT NULL DEFAULT 'pending',
  "attempts" integer NOT NULL DEFAULT 0,
  "result_key" text,
  "result_hash" text,
  "has_toc" boolean,
  "error" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "ocr_jobs_status_check"
    CHECK ("status" IN ('pending', 'processing', 'done', 'failed'))
);

CREATE INDEX IF NOT EXISTS "idx_ocr_jobs_status" ON "ocr_jobs" ("status");
CREATE INDEX IF NOT EXISTS "idx_ocr_jobs_book_id" ON "ocr_jobs" ("book_id");
