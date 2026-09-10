"""OCR worker for scanned PDFs (task 06-15-pdf-ocr-searchable, PR2b+PR3).

A long-running poller. Each loop:

  1. Atomically claim one `pending` row from `public.ocr_jobs`
     (UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1)),
     setting it to `processing` and incrementing `attempts`.
  2. Confirm the source object exists in MinIO. The enqueue point in
     `/api/storage/upload` runs *before* the client finishes the presigned
     PUT, so the object may not have landed yet. If missing, revert to
     `pending` WITHOUT consuming a retry (decrement the attempt we just
     incremented) and try again on a later loop.
  3. Download the source PDF, run `ocrmypdf --force-ocr -l <langs>
     --output-type pdf` (pages and page numbers unchanged).
  4. (PR3) Best-effort printed-TOC parsing → PDF outline bookmarks.
     On success, `has_toc` is set true and the PDF gains navigable bookmarks.
     On any failure, `has_toc` stays false and the OCR result is unaffected.
  5. Upload the searchable (and optionally TOC-bearing) copy to a neutral
     temp key, flip the row to `done`.

Contract (PRD Decision 9 = 方案 X — strictly enforced):
  The worker writes ONLY `ocr_jobs` + the new temp object. It NEVER computes a
  book_hash, NEVER writes books/files/configs/notes.  `result_hash` stays NULL.
  The client (PR2c) downloads the temp object, recomputes the hash with its own
  partialMD5, uploads to the real key, creates the book row, and registers the
  files row.
"""

from __future__ import annotations

import logging
import os
import signal
import subprocess
import sys
import tempfile
import threading
import time
from typing import Optional

import boto3
import psycopg
from botocore.config import Config
from botocore.exceptions import ClientError

from toc import process_toc

# --------------------------------------------------------------------------- #
# Configuration (all from env; compose injects these — see docker/compose.yaml)
# --------------------------------------------------------------------------- #

BUCKET = os.environ["S3_BUCKET_NAME"]
LANGS = os.environ.get("OCR_LANGS", "chi_sim+eng")
MAX_ATTEMPTS = int(os.environ.get("OCR_MAX_ATTEMPTS", "3"))
POLL_INTERVAL_SEC = int(os.environ.get("OCR_POLL_INTERVAL_SEC", "5"))
JOB_TIMEOUT_SEC = int(os.environ.get("OCR_JOB_TIMEOUT_SEC", "600"))
# Worker-crash recovery: rows stuck in `processing` longer than this (a worker
# died mid-job) are reclaimable. 0 disables reclaiming.
STUCK_PROCESSING_SEC = int(os.environ.get("OCR_STUCK_PROCESSING_SEC", "1800"))
# `user` (default): legacy C-side supabase ocr_jobs + temp key under user id.
# `admin`: admin Postgres ocr_jobs keyed by book_id; promote via HTTP.
OCR_MODE = os.environ.get("OCR_MODE", "user").strip().lower()
ADMIN_PROMOTE_URL = os.environ.get("ADMIN_PROMOTE_URL", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()

logging.basicConfig(
    level=os.environ.get("OCR_LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s [ocr-worker] %(message)s",
    stream=sys.stdout,
)
log = logging.getLogger("ocr-worker")


# --------------------------------------------------------------------------- #
# Graceful shutdown
# --------------------------------------------------------------------------- #


class Shutdown:
    """SIGTERM/SIGINT-aware stop flag, with an interruptible sleep.

    A claimed job is allowed to finish (its DB row would otherwise be left in
    `processing`); we only stop *between* loops.
    """

    def __init__(self) -> None:
        self._event = threading.Event()
        signal.signal(signal.SIGTERM, self._handle)
        signal.signal(signal.SIGINT, self._handle)

    def _handle(self, signum: int, _frame: object) -> None:
        log.info("received signal %s, stopping after current job", signum)
        self._event.set()

    @property
    def requested(self) -> bool:
        return self._event.is_set()

    def sleep(self, seconds: float) -> None:
        # Wakes immediately on shutdown so the poll interval doesn't delay exit.
        self._event.wait(seconds)


# --------------------------------------------------------------------------- #
# Pure helpers (unit-testable without db/minio/ocrmypdf)
# --------------------------------------------------------------------------- #


def build_dsn(env: dict[str, str]) -> str:
    """Postgres DSN for a direct service-role connection (no PostgREST).

    Mirrors the `db:5432` connection style of the auth/rest services.
    """
    return (
        f"postgresql://{env['POSTGRES_USER']}:{env['POSTGRES_PASSWORD']}"
        f"@{env['POSTGRES_HOST']}:{env['POSTGRES_PORT']}/{env['POSTGRES_DB']}"
    )


def build_result_key(user_id: str, job_id: str) -> str:
    """Neutral temp key for the OCR output.

    User mode: `{user_id}/Readest/_ocr_tmp/{job_id}.pdf` (client promotes).
    Admin mode: `books/ocr_tmp/{job_id}.pdf` (admin promote API replaces raw).
    """
    if OCR_MODE == "admin":
        return f"books/ocr_tmp/{job_id}.pdf"
    return f"{user_id}/Readest/_ocr_tmp/{job_id}.pdf"


def next_status_on_failure(attempts: int, max_attempts: int) -> str:
    """Retry vs. give up.

    `attempts` is the value AFTER the claim incremented it (i.e. the count of
    times this job has now been picked up). Once it reaches the cap we stop and
    mark `failed`; otherwise revert to `pending` for another pass.
    """
    return "failed" if attempts >= max_attempts else "pending"


def ocr_command(src: str, dst: str, langs: str) -> list[str]:
    """ocrmypdf invocation.

    --force-ocr (NOT --skip-text): rasterize every page and OCR it. Scanned
                 magazines/books commonly carry a printed footer page number as
                 a genuine text object (1-2 chars/page), which --skip-text reads
                 as "this page already has text" and skips OCR for the WHOLE
                 page — leaving the image body unsearchable. Verified on real
                 material (《阳光》093期): --skip-text OCR'd only 9/78 pages,
                 --force-ocr lifted it to 74/78 and made the body Chinese text
                 searchable. Rasterizing is lossless for scans (the page already
                 is an image), and ocrmypdf still preserves page count/numbers.
    --output-type pdf: standard PDF (not PDF/A) to minimize structural rewrite.
    ocrmypdf overlays a hidden text layer; it does not add/remove/reorder pages,
    so page count and page numbers are preserved.
    """
    return [
        "ocrmypdf",
        "--force-ocr",
        "-l",
        langs,
        "--output-type",
        "pdf",
        src,
        dst,
    ]


# --------------------------------------------------------------------------- #
# Effectful helpers
# --------------------------------------------------------------------------- #


def make_s3_client() -> "boto3.client":
    # forcePathStyle equivalent (MinIO); mirrors src/utils/s3.ts.
    return boto3.client(
        "s3",
        endpoint_url=os.environ["S3_ENDPOINT"],
        region_name=os.environ.get("S3_REGION", "us-east-1"),
        aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
        config=Config(s3={"addressing_style": "path"}),
    )


def object_exists(s3: "boto3.client", key: str) -> bool:
    try:
        s3.head_object(Bucket=BUCKET, Key=key)
        return True
    except ClientError as err:
        code = err.response.get("Error", {}).get("Code")
        if code in ("404", "NoSuchKey", "NotFound"):
            return False
        # Unexpected S3 error (auth, network) — surface it as a real failure.
        raise


def run_ocr(src: str, dst: str) -> None:
    cmd = ocr_command(src, dst, LANGS)
    log.info("running: %s", " ".join(cmd))
    # check=True → non-zero exit raises CalledProcessError (counts as failure).
    # timeout → TimeoutExpired raises (also counts as a failure / attempt).
    subprocess.run(cmd, check=True, timeout=JOB_TIMEOUT_SEC)


# --------------------------------------------------------------------------- #
# SQL
# --------------------------------------------------------------------------- #

# Atomic single-row claim. FOR UPDATE SKIP LOCKED makes concurrent workers pick
# different rows with zero contention. attempts++ here doubles as the retry
# counter.
CLAIM_SQL_USER = """
UPDATE public.ocr_jobs
SET status = 'processing', attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM public.ocr_jobs
  WHERE status = 'pending'
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, user_id, book_hash, src_key, attempts;
"""

CLAIM_SQL_ADMIN = """
UPDATE public.ocr_jobs
SET status = 'processing', attempts = attempts + 1, updated_at = now()
WHERE id = (
  SELECT id FROM public.ocr_jobs
  WHERE status = 'pending'
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED
  LIMIT 1
)
RETURNING id, book_id, src_key, attempts;
"""

MARK_BOOK_PROCESSING_SQL = """
UPDATE public.books
SET ocr_status = 'processing'
WHERE id = %s
"""

MARK_BOOK_FAILED_SQL = """
UPDATE public.books
SET ocr_status = 'failed'
WHERE id = %s
"""

# Recover rows abandoned by a crashed worker: processing for too long → pending.
# attempts is intentionally NOT decremented (a crash mid-OCR still cost an
# attempt). 0 disables.
RECLAIM_STUCK_SQL = """
UPDATE public.ocr_jobs
SET status = 'pending', updated_at = now()
WHERE status = 'processing'
  AND updated_at < now() - make_interval(secs => %s)
"""

MARK_DONE_SQL = """
UPDATE public.ocr_jobs
SET status = 'done', result_key = %s, has_toc = %s, error = NULL, updated_at = now()
WHERE id = %s
"""

# Admin: stash result_key before promote; status stays processing until promote
# confirms (promote flips to done).
MARK_RESULT_READY_SQL = """
UPDATE public.ocr_jobs
SET result_key = %s, has_toc = %s, error = NULL, updated_at = now()
WHERE id = %s
"""

# Non-fatal TOC error: the job is already done, but we surface the TOC failure
# reason in the error column so the client can choose to show it.
MARK_TOC_ERROR_SQL = """
UPDATE public.ocr_jobs
SET error = %s, updated_at = now()
WHERE id = %s
"""

# Object not yet landed: hand the job back to pending WITHOUT burning a retry.
# We undo the increment the claim applied so a slow upload doesn't exhaust the
# attempt budget.
REQUEUE_NOT_READY_SQL = """
UPDATE public.ocr_jobs
SET status = 'pending', attempts = attempts - 1, updated_at = now()
WHERE id = %s
"""

MARK_FAILED_OR_RETRY_SQL = """
UPDATE public.ocr_jobs
SET status = %s, error = %s, updated_at = now()
WHERE id = %s
"""


# --------------------------------------------------------------------------- #
# Job processing
# --------------------------------------------------------------------------- #


def claim_job(conn: psycopg.Connection) -> Optional[tuple]:
    sql = CLAIM_SQL_ADMIN if OCR_MODE == "admin" else CLAIM_SQL_USER
    with conn.cursor() as cur:
        cur.execute(sql)
        row = cur.fetchone()
        if row is not None and OCR_MODE == "admin":
            # row = (id, book_id, src_key, attempts)
            cur.execute(MARK_BOOK_PROCESSING_SQL, (row[1],))
    conn.commit()
    return row


def reclaim_stuck(conn: psycopg.Connection) -> int:
    if STUCK_PROCESSING_SEC <= 0:
        return 0
    with conn.cursor() as cur:
        cur.execute(RECLAIM_STUCK_SQL, (STUCK_PROCESSING_SEC,))
        count = cur.rowcount
    conn.commit()
    return count


def _update(conn: psycopg.Connection, sql: str, params: tuple) -> None:
    with conn.cursor() as cur:
        cur.execute(sql, params)
    conn.commit()


def call_admin_promote(job_id: str) -> None:
    """POST /api/admin/ocr/promote — replaces book raw + triggers sync."""
    if not ADMIN_PROMOTE_URL:
        raise RuntimeError("ADMIN_PROMOTE_URL is required in OCR_MODE=admin")
    if not CRON_SECRET:
        raise RuntimeError("CRON_SECRET is required in OCR_MODE=admin")
    import json
    import urllib.error
    import urllib.request

    req = urllib.request.Request(
        ADMIN_PROMOTE_URL,
        data=json.dumps({"jobId": job_id}).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {CRON_SECRET}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            if resp.status >= 400:
                raise RuntimeError(f"promote HTTP {resp.status}: {body}")
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"promote HTTP {err.code}: {detail}") from err


def process_job(conn: psycopg.Connection, s3: "boto3.client", job: tuple) -> None:
    if OCR_MODE == "admin":
        job_id, book_id, src_key, attempts = job
        owner_key = str(book_id)
        log.info(
            "claimed admin job %s (book_id=%s, attempt=%s/%s)",
            job_id,
            book_id,
            attempts,
            MAX_ATTEMPTS,
        )
    else:
        job_id, user_id, book_hash, src_key, attempts = job
        owner_key = user_id
        book_id = None
        log.info(
            "claimed job %s (book_hash=%s, attempt=%s/%s)",
            job_id,
            book_hash,
            attempts,
            MAX_ATTEMPTS,
        )

    try:
        # Source may not have landed yet (enqueue precedes the client's PUT).
        # A clean "not found" requeues WITHOUT burning a retry; any other S3
        # error (auth, transient network) falls through to the failure handler
        # below so the row doesn't get stranded in `processing` until the
        # stuck-reclaim timeout.
        if not object_exists(s3, src_key):
            log.info("source %s not in bucket yet; requeue without consuming a retry", src_key)
            _update(conn, REQUEUE_NOT_READY_SQL, (job_id,))
            return

        with tempfile.TemporaryDirectory(prefix="ocr-") as workdir:
            src_path = os.path.join(workdir, "in.pdf")
            dst_path = os.path.join(workdir, "out.pdf")

            s3.download_file(BUCKET, src_key, src_path)
            run_ocr(src_path, dst_path)

            # PR3: best-effort printed-TOC parsing → PDF outline bookmarks.
            # Failures here do NOT block the OCR result (PRD Decision 7).
            has_toc = False
            toc_error: Optional[str] = None
            try:
                toc_result = process_toc(
                    dst_path,
                    api_key=os.environ.get("R1_API_KEY") or None,
                    model=os.environ.get("OCR_TOC_MODEL", "deepseek-r1"),
                )
                has_toc = toc_result["has_toc"]
                if toc_result["error"]:
                    toc_error = toc_result["error"]
                    log.warning("job %s TOC: %s", job_id, toc_error)
            except Exception as exc:
                # Catch-all: ensure a bug in toc.py never crashes the worker.
                toc_error = f"TOC: unexpected error in process_toc: {exc}"
                log.warning("job %s %s", job_id, toc_error)

            result_key = build_result_key(owner_key, str(job_id))
            s3.upload_file(dst_path, BUCKET, result_key)

        if OCR_MODE == "admin":
            _update(conn, MARK_RESULT_READY_SQL, (result_key, has_toc, job_id))
            if toc_error:
                _update(conn, MARK_TOC_ERROR_SQL, (toc_error[:1000], job_id))
            call_admin_promote(str(job_id))
            log.info("job %s promoted (has_toc=%s)", job_id, has_toc)
        else:
            # result_hash deliberately left NULL — the client computes it with partialMD5.
            _update(conn, MARK_DONE_SQL, (result_key, has_toc, job_id))
            if toc_error:
                _update(conn, MARK_TOC_ERROR_SQL, (toc_error[:1000], job_id))
            log.info("job %s done → %s (has_toc=%s)", job_id, result_key, has_toc)
    except Exception as err:  # noqa: BLE001 — any failure becomes retry/failed
        status = next_status_on_failure(attempts, MAX_ATTEMPTS)
        message = f"{type(err).__name__}: {err}"[:1000]
        log.warning("job %s failed (→ %s): %s", job_id, status, message)
        _update(conn, MARK_FAILED_OR_RETRY_SQL, (status, message, job_id))
        if OCR_MODE == "admin" and book_id is not None and status == "failed":
            _update(conn, MARK_BOOK_FAILED_SQL, (book_id,))


# --------------------------------------------------------------------------- #
# Main loop
# --------------------------------------------------------------------------- #


def main() -> None:
    shutdown = Shutdown()
    dsn = build_dsn(dict(os.environ))
    s3 = make_s3_client()
    log.info(
        "starting (mode=%s, bucket=%s, langs=%s, poll=%ss, max_attempts=%s, timeout=%ss)",
        OCR_MODE,
        BUCKET,
        LANGS,
        POLL_INTERVAL_SEC,
        MAX_ATTEMPTS,
        JOB_TIMEOUT_SEC,
    )

    while not shutdown.requested:
        try:
            # autocommit=False: claim + commit is the transaction boundary that
            # releases the FOR UPDATE row lock.
            with psycopg.connect(dsn, autocommit=False) as conn:
                while not shutdown.requested:
                    recovered = reclaim_stuck(conn)
                    if recovered:
                        log.info("reclaimed %s stuck processing job(s)", recovered)

                    job = claim_job(conn)
                    if job is None:
                        shutdown.sleep(POLL_INTERVAL_SEC)
                        continue

                    process_job(conn, s3, job)
        except psycopg.OperationalError as err:
            # db not up yet (no healthcheck → depends_on is service_started) or
            # connection dropped. Back off and reconnect.
            log.warning("db connection problem, retrying in %ss: %s", POLL_INTERVAL_SEC, err)
            shutdown.sleep(POLL_INTERVAL_SEC)
        except Exception as err:  # noqa: BLE001 — never let the loop die
            log.exception("unexpected worker error, backing off: %s", err)
            shutdown.sleep(POLL_INTERVAL_SEC)

    log.info("stopped")


if __name__ == "__main__":
    main()
