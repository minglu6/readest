"""Unit tests for the OCR worker's pure logic.

Covers only the env-free, dependency-free helpers: DSN/result-key building,
the OCR command shape, and the retry-vs-fail decision. Anything touching
Postgres, MinIO, or ocrmypdf is exercised in a real container (see README).

Run (inside the worker image, or any venv with pytest):
    S3_BUCKET_NAME=readest-files pytest docker/ocr-worker/test_worker.py
"""

import importlib
import os

import pytest

# worker.py reads S3_BUCKET_NAME at import time; provide it before importing.
os.environ.setdefault("S3_BUCKET_NAME", "readest-files")

worker = importlib.import_module("worker")


# --------------------------------------------------------------------------- #
# build_dsn
# --------------------------------------------------------------------------- #


def test_build_dsn_uses_service_name_host():
    dsn = worker.build_dsn(
        {
            "POSTGRES_USER": "postgres",
            "POSTGRES_PASSWORD": "s3cr3t",
            "POSTGRES_HOST": "db",
            "POSTGRES_PORT": "5432",
            "POSTGRES_DB": "postgres",
        }
    )
    assert dsn == "postgresql://postgres:s3cr3t@db:5432/postgres"


# --------------------------------------------------------------------------- #
# build_result_key — the PRD Decision 9 neutral temp key contract
# --------------------------------------------------------------------------- #


def test_build_result_key_is_neutral_temp_path():
    key = worker.build_result_key("U12345", "9f1c0b3a-1111-2222-3333-444455556666")
    assert key == "U12345/Readest/_ocr_tmp/9f1c0b3a-1111-2222-3333-444455556666.pdf"


def test_build_result_key_not_hash_based_books_path():
    # Must NOT collide with the real `Books/<hash>/<hash>.pdf` key space; the
    # worker does not know the new hash (client computes it on promotion).
    key = worker.build_result_key("U1", "job-id")
    assert "/Readest/Books/" not in key
    assert "/_ocr_tmp/" in key


# --------------------------------------------------------------------------- #
# next_status_on_failure — retry vs give up
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "attempts,expected",
    [
        (1, "pending"),  # first failure → retry
        (2, "pending"),  # second failure → retry
        (3, "failed"),  # third (== cap) → give up
        (4, "failed"),  # over cap → give up
    ],
)
def test_next_status_on_failure_default_cap(attempts, expected):
    assert worker.next_status_on_failure(attempts, 3) == expected


def test_next_status_on_failure_respects_custom_cap():
    assert worker.next_status_on_failure(1, 1) == "failed"
    assert worker.next_status_on_failure(4, 5) == "pending"


# --------------------------------------------------------------------------- #
# ocr_command — page-preserving invocation
# --------------------------------------------------------------------------- #


def test_ocr_command_shape():
    cmd = worker.ocr_command("/tmp/in.pdf", "/tmp/out.pdf", "chi_sim+eng")
    assert cmd == [
        "ocrmypdf",
        "--force-ocr",
        "-l",
        "chi_sim+eng",
        "--output-type",
        "pdf",
        "/tmp/in.pdf",
        "/tmp/out.pdf",
    ]


def test_ocr_command_forces_ocr_so_footer_page_numbers_dont_skip_pages():
    # --force-ocr (not --skip-text): scanned pages often carry a printed footer
    # page number as a real text object, which --skip-text would treat as "page
    # already has text" and skip OCR for the whole page (verified: only 9/78
    # pages OCR'd on real material). --force-ocr rasterizes every page; it is
    # lossless for scans and still preserves page count/numbers.
    cmd = worker.ocr_command("a", "b", "eng")
    assert "--force-ocr" in cmd
    assert "--skip-text" not in cmd
    # input/output are the last two positional args (distinct paths = "save as").
    assert cmd[-2:] == ["a", "b"]
