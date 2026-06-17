# Python OCR worker for scanned PDFs (task 06-15-pdf-ocr-searchable, PR2b).
#
# Polls public.ocr_jobs (Postgres) for pending jobs, fetches the original
# scanned PDF from MinIO (readest-files), adds a hidden OCR text layer via
# ocrmypdf + tesseract (chi_sim + eng), uploads the searchable copy to a
# neutral temp key, and flips the row to done/failed.
#
# The worker writes ONLY ocr_jobs + the new object. It never computes a
# book_hash and never touches books/configs/notes — the client (PR2c) downloads
# the temp object, recomputes the hash, and creates the book on its side.
#
# The repo has no prior Python service; we mirror apps/readest-admin/Dockerfile
# (-slim single stage + ENTRYPOINT). Debian ships ocrmypdf/tesseract + language
# packs, so one apt-get installs the whole OCR toolchain.
FROM python:3.12-slim

# OCR toolchain. ocrmypdf pulls in tesseract + ghostscript; the language packs
# (chi_sim + eng) must be installed explicitly. PyMuPDF (pip, below) is used by
# toc.py for printed-TOC outline parsing (PR3).
RUN apt-get update && apt-get install -y --no-install-recommends \
      ocrmypdf \
      tesseract-ocr \
      tesseract-ocr-chi-sim \
      tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY worker.py ./
COPY toc.py ./

# -u: unbuffered stdout so `docker compose logs` shows progress in real time.
ENTRYPOINT ["python", "-u", "worker.py"]
