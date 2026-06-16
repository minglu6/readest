# OCR worker

Server-side OCR for scanned PDFs (task `06-15-pdf-ocr-searchable`, PR2b).

A long-running Python poller that turns image-only PDFs into searchable ones:

1. Atomically claims one `pending` row from `public.ocr_jobs`
   (`FOR UPDATE SKIP LOCKED`), marking it `processing`.
2. Confirms the source object exists in MinIO (the enqueue point in
   `/api/storage/upload` runs _before_ the client finishes its presigned PUT,
   so the object may lag).
3. Runs `ocrmypdf --force-ocr -l chi_sim+eng --output-type pdf` to add a hidden
   text layer. `--force-ocr` (not `--skip-text`) is deliberate: scanned pages
   often carry a printed footer page number as a real text object, which
   `--skip-text` reads as "page already has text" and skips OCR for the whole
   page — leaving the body unsearchable (verified on real material: only 9/78
   pages OCR'd with `--skip-text` vs 74/78 with `--force-ocr`). Rasterizing is
   lossless for scans, and page count / page numbers are unchanged.
4. Uploads the searchable copy to a **neutral temp key** and flips the row to
   `done` / `failed`.

## Contract (do not break)

The worker writes **only** `ocr_jobs` and the new temp object. It **never**:

- computes a `book_hash` (the client recomputes it with `partialMD5` on download),
- writes `books` / `files` / `book_configs` / `book_notes`,
- parses an outline / inserts a cover (that is PR3).

So `result_hash` and `has_toc` stay `NULL`. The client (PR2c) downloads the
temp object, recomputes the hash, uploads it to the real `Books/<hash>/<hash>.pdf`
key, creates the book row, registers the `files` row, then deletes the temp
object and the local placeholder.

### State machine (`ocr_jobs.status`)

```
pending ──claim (attempts++)──▶ processing ──ok──▶ done (result_key set)
                                      │
                                      ├─ source not in bucket ─▶ pending (attempts−−, no retry burned)
                                      ├─ failure, attempts < max ─▶ pending (retry)
                                      └─ failure, attempts ≥ max ─▶ failed (error set)
```

`result_key = "{user_id}/Readest/_ocr_tmp/{job_id}.pdf"`.

Rows left in `processing` by a crashed worker are requeued after
`OCR_STUCK_PROCESSING_SEC`.

## Configuration (env)

Reuses the stack's `POSTGRES_*`, `MINIO_ROOT_*`, and `S3_BUCKET_NAME`. Connects
to `db:5432` (service-role, direct — PostgREST can't express row locks) and
`minio:9000` over the compose network. Worker-specific knobs (defaults in
`docker/.env.example`): `OCR_POLL_INTERVAL_SEC`, `OCR_MAX_ATTEMPTS`,
`OCR_JOB_TIMEOUT_SEC`, `OCR_STUCK_PROCESSING_SEC`, `OCR_LANGS`.

## Build & run

The worker is part of the main stack:

```bash
cd docker
docker compose up -d --build ocr-worker
docker compose logs -f ocr-worker
```

Standalone build (for image sanity):

```bash
docker build -t readest-ocr-worker docker/ocr-worker
```

> The image installs `ocrmypdf` + `tesseract-ocr` + `tesseract-ocr-chi-sim` +
> `tesseract-ocr-eng` via apt (Debian), so it is a few hundred MB and the build
> downloads packages — expect a slow first build.

## Manual verification (end-to-end, needs the stack up)

1. Put a scanned PDF in the bucket at a known key, e.g.:

   ```bash
   docker compose cp scanned.pdf minio:/tmp/scanned.pdf
   docker compose exec minio mc alias set m http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
   docker compose exec minio mc cp /tmp/scanned.pdf "m/$S3_BUCKET_NAME/U-test/Readest/Books/deadbeef/deadbeef.pdf"
   ```

2. Insert a job (uses the `postgres` superuser like the worker does):

   ```bash
   docker compose exec db psql -U postgres -d postgres -c \
     "INSERT INTO public.ocr_jobs (user_id, book_hash, src_key) \
      VALUES ('U-test', 'deadbeef', 'U-test/Readest/Books/deadbeef/deadbeef.pdf');"
   ```

3. Watch it flow `pending → processing → done`:

   ```bash
   docker compose logs -f ocr-worker
   docker compose exec db psql -U postgres -d postgres -c \
     "SELECT id, status, attempts, result_key, error FROM public.ocr_jobs ORDER BY created_at DESC LIMIT 5;"
   ```

4. Confirm the searchable copy landed at `result_key` and that its text is
   selectable (download from the MinIO console at `:9001`, open, try selecting
   text on a previously image-only page).

> ⚠ Chinese OCR quality and exact `ocrmypdf` flag behavior (`--force-ocr`,
> language packs) should be confirmed by an actual run inside this image. The
> command shape is verified by `test_worker.py`; OCR output quality is not.

## Unit tests

Pure helpers only (no db/minio/ocrmypdf needed):

```bash
S3_BUCKET_NAME=readest-files pytest docker/ocr-worker/test_worker.py
```

This is a standalone Python service and is intentionally **not** part of
`pnpm test` / `pnpm lint` (the JS toolchain).
