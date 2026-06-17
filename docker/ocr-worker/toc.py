"""Printed-TOC / outline parsing pipeline (task 06-15-pdf-ocr-searchable, PR3).

Runs AFTER ocrmypdf has added a hidden text layer. Best-effort: any step that
fails gracefully skips without blocking the OCR result (PRD Decision 7).

Pipeline:
  1. detect_toc_page()      — scan first N OCR'd pages for TOC indicators
  2. render_page_png()       — render the detected page as PNG bytes
  3. parse_toc_via_llm()     — multimodal LLM (r1 / Qwen3.5-397B-A17B, OpenAI-compatible) extracts [[lvl, title, pg], ...]
  4. parse_toc_fallback()    — regex heuristics when no API key / LLM fails
  5. compute_page_offset()   — map printed page numbers to PDF physical pages
  6. write_toc()             — doc.set_toc() to add PDF outline bookmarks
  7. verify_toc()            — spot-check a few entries align with page text

Public API:
  process_toc(ocr_pdf_path, *, api_key=None, model="deepseek-r1", max_toc_pages=10)
    -> {"has_toc": bool, "toc_items": list|None, "toc_page": int|None, "error": str|None}

Never raises — all exceptions are caught internally and reflected in the return dict.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
from typing import Any, List, Optional

import fitz  # PyMuPDF

log = logging.getLogger("ocr-worker.toc")

# --------------------------------------------------------------------------- #
# Constants
# --------------------------------------------------------------------------- #

# TOC page detection thresholds (empirical; tuned for Chinese magazines).
TOC_SCORE_MIN = 5  # minimum score to consider a page a TOC candidate
TOC_MAX_PAGES = 10  # default scan depth

# Page offset verification — how many article entries to check.
OFFSET_MAX_CHECKS = 5
VERIFY_SAMPLE_COUNT = 5

# LLM timeout/retry
LLM_MAX_TOKENS = 4096
LLM_RETRIES = 1  # one retry on failure

# DPI for page rendering sent to the multimodal model.
RENDER_DPI = 150


# --------------------------------------------------------------------------- #
# 1. TOC page detection
# --------------------------------------------------------------------------- #


def detect_toc_page(doc: fitz.Document, max_pages: int = TOC_MAX_PAGES) -> int | None:
    """Scan first `max_pages` for printed table-of-contents indicators.

    Scoring (per page):
      - contains "目录" / "目 录" / "contents" / "CONTENTS" (whitespace-tolerant)  → +10
      - contains page-range patterns like "08-17" or "12 – 15"                     → +2 each
      - contains orphan numeric lines (standalone page numbers)                     → +1 each

    Returns 0-based page index of the highest-scoring page, or None if best < 5.
    """
    best_score = 0
    best_page: int | None = None
    limit = min(max_pages, doc.page_count)

    # Whitespace-tolerant "目 录" / "目  录" → collapse all horizontal space.
    toc_keyword = re.compile(r"目\s*录", re.IGNORECASE)
    toc_keyword_en = re.compile(r"contents", re.IGNORECASE)
    # Page ranges: "08-17", "12 – 15", "8—20"
    page_range = re.compile(r"\d{2,3}\s*[-–—]\s*\d{2,3}")
    # Standalone numbers on their own line (likely TOC page numbers).
    orphan_num = re.compile(r"(?:^|\n)\s*\d{1,3}\s*(?:\n|$)")

    for idx in range(limit):
        text = doc[idx].get_text()
        score = 0

        if toc_keyword.search(text) or toc_keyword_en.search(text):
            score += 10
        score += len(page_range.findall(text)) * 2
        score += len(orphan_num.findall(text)) * 1

        if score > best_score:
            best_score = score
            best_page = idx

    if best_score < TOC_SCORE_MIN:
        log.info(
            "detect_toc_page: no candidate (best_score=%s < %s)",
            best_score,
            TOC_SCORE_MIN,
        )
        return None

    log.info(
        "detect_toc_page: page %s (0-based), score=%s",
        best_page,
        best_score,
    )
    return best_page


# --------------------------------------------------------------------------- #
# 2. Render page as PNG
# --------------------------------------------------------------------------- #


def render_page_png(doc: fitz.Document, page_idx: int, dpi: int = RENDER_DPI) -> bytes:
    """Render a single page to PNG bytes (in memory, no disk I/O).

    `page_idx` is 0-based.  `dpi` controls resolution of the output image and
    is passed directly to PyMuPDF's `get_pixmap`.
    """
    page = doc[page_idx]
    pix = page.get_pixmap(dpi=dpi)
    return pix.tobytes("png")


# --------------------------------------------------------------------------- #
# 3. LLM-based TOC parsing (r1 / Qwen3.5-397B-A17B, OpenAI-compatible endpoint)
# --------------------------------------------------------------------------- #


def _build_toc_prompt() -> str:
    return (
        "Extract the complete table of contents from this scanned magazine page.\n"
        "Return a JSON array only (no explanation, no markdown code fences).\n"
        "\n"
        "Each entry: [level, title, page_number]\n"
        "- level: 1 for section/column/rubric name, 2 for individual article/story title\n"
        "- title: exact Chinese text from the image (preserve original characters)\n"
        "- page_number: the printed page number shown (integer)\n"
        "\n"
        'Example: [[1, "发展·网络", 8], [2, "政府专班服务提振信心，凝聚各方力量共克时艰", 9], ...]\n'
        "\n"
        "Rules:\n"
        "- Read text directly from the image; ignore any embedded OCR text that may be noisy\n"
        "- Clean up visual artifacts (decorative borders, editor credits, etc.) — only extract TOC entries\n"
        '- Page ranges like "08-17": use the start page (8) as the section\'s page_number\n'
        "- Return ONLY the JSON array"
    )


def _extract_json_array(raw: str) -> list[list]:
    """Strip markdown fences / leading text, then json.loads the remaining content."""
    # Try removing ```json / ``` fences first.
    stripped = raw.strip()
    for fence in ("```json", "```"):
        if stripped.startswith(fence):
            stripped = stripped[len(fence) :].strip()
        if stripped.endswith("```"):
            stripped = stripped[: -len("```")].strip()

    # If the response starts with '[' we're already at the array; otherwise
    # look for the first '['.
    bracket_pos = stripped.find("[")
    if bracket_pos >= 0:
        stripped = stripped[bracket_pos:]

    return json.loads(stripped)


def parse_toc_via_llm(
    png_bytes: bytes,
    api_key: str,
    model: str = "deepseek-r1",
) -> list[list]:
    """Send the PNG to the r1 / Qwen3.5-397B-A17B OpenAI-compatible endpoint
    and parse the returned TOC.

    Raises on network/auth/parse errors so the caller can catch and fall back.
    """

    # Lazy import so the worker can import toc.py without openai installed
    # (graceful skip when R1_API_KEY is absent).
    import openai  # type: ignore[import-untyped]

    client = openai.OpenAI(
        base_url="https://aigw.sungrow.cn/ds/v1",
        api_key=api_key,
        timeout=120,
    )
    image_b64 = base64.b64encode(png_bytes).decode("ascii")
    prompt = _build_toc_prompt()

    last_err: Optional[Exception] = None
    for attempt in range(LLM_RETRIES + 1):
        try:
            response = client.chat.completions.create(
                model=model,
                max_tokens=LLM_MAX_TOKENS,
                extra_body={"chat_template_kwargs": {"enable_thinking": False}},
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image_url",
                                "image_url": {
                                    "url": f"data:image/png;base64,{image_b64}",
                                },
                            },
                            {"type": "text", "text": prompt},
                        ],
                    }
                ],
            )
            raw_text = response.choices[0].message.content
            parsed = _extract_json_array(raw_text)
            log.info("parse_toc_via_llm: extracted %s entries", len(parsed))
            return parsed
        except Exception as exc:
            last_err = exc
            log.warning("parse_toc_via_llm attempt %s/%s: %s", attempt + 1, LLM_RETRIES + 1, exc)

    raise RuntimeError(f"LLM TOC parsing failed after {LLM_RETRIES + 1} attempts") from last_err


# --------------------------------------------------------------------------- #
# 4. Rule-based fallback parsing
# --------------------------------------------------------------------------- #


# Recognise section/column headers like "发展·网络", "新品·行业", "管理·实务".
_SECTION_PATTERN = re.compile(r"^[一-鿿]{2,4}[·•][一-鿿]{2,4}$")

# Recognise a TOC entry line: trailing page number, possibly preceded by dots.
# e.g. "政府专班服务提振信心...............................09"
#      "长庆油田巨厚层连续油管分布式光纤产液剖面测试技术研究与应用....14"
_TOC_LINE_PATTERN = re.compile(r"^(.+?)\s*[.．·…]{2,}\s*(\d{1,3})\s*$")
# Fallback: no dots, just trailing digits separated by spaces
_TOC_LINE_PATTERN_B = re.compile(r"^(.+?)\s{2,}(\d{1,3})\s*$")

# Lines that are pure decoration / artifacts to skip.
_SKIP_PREFIX = re.compile(
    r"^("
    r"目录|目\s*录|目次|CONTENTS|contents|"
    r"责编[：:]|编辑[：:]|责任编辑[：:]|美术编辑[：:]|"
    r"总第|刊号|ISSN|CN\s|邮发代号|广告|封面|封底|"
    r"\d{4}年|第\d+期"
    r")"
)


def _is_section_header(line: str) -> bool:
    return bool(_SECTION_PATTERN.match(line.strip()))


def _is_skip_line(line: str) -> bool:
    stripped = line.strip()
    if not stripped:
        return True
    return bool(_SKIP_PREFIX.match(stripped))


def parse_toc_fallback(doc: fitz.Document, page_idx: int) -> list[list] | None:
    """Heuristic extraction of TOC entries from the OCR'd text of a single page.

    Used when no r1 API key is available or LLM parsing fails.
    Less accurate than the LLM path but provides a rough outline.
    """
    text = doc[page_idx].get_text("text")
    lines = text.split("\n")
    entries: list[list] = []
    current_section: Optional[str] = None

    for raw_line in lines:
        line = raw_line.strip()
        if _is_skip_line(line):
            continue

        if _is_section_header(line):
            current_section = line
            entries.append([1, line, 0])  # page filled later from first article
            continue

        # Try dotted-separator pattern first, then whitespace-separated fallback.
        m = _TOC_LINE_PATTERN.match(line) or _TOC_LINE_PATTERN_B.match(line)
        if m:
            title = m.group(1).strip()
            page = int(m.group(2))
            # Skip implausibly short titles (likely noise).
            if len(title) < 4:
                continue
            entries.append([2, title, page])

            # Back-fill current section's page if not yet set.
            if current_section is not None and entries and entries[-2][0] == 1 and entries[-2][2] == 0:
                entries[-2][2] = page
            continue

        # If the line is a short numeric string, it might be a continuation of
        # the previous entry's page — skip.
        if re.match(r"^\d{1,3}$", line) and entries:
            continue

    if not entries:
        log.info("parse_toc_fallback: no entries extracted")
        return None

    # Remove section headers that never got a page (orphan section with no articles).
    entries = [e for e in entries if not (e[0] == 1 and e[2] == 0)]

    log.info("parse_toc_fallback: extracted %s entries", len(entries))
    return entries if entries else None


# --------------------------------------------------------------------------- #
# 5. Page offset computation
# --------------------------------------------------------------------------- #


def _extract_search_term(title: str) -> str:
    """Pick a searchable substring from a TOC title.

    Strategy: grab the first run of 4+ consecutive CJK characters.  If none,
    fall back to the first 8 chars of the title (stripped of spaces).
    """
    m = re.match(r"[一-鿿㐀-䶿]{4,}", title)
    if m:
        return m.group()
    # Fallback: first 8 non-space characters.
    clean = re.sub(r"\s+", "", title)
    return clean[:8]


def compute_page_offset(
    toc_items: list[list],
    doc: fitz.Document,
    toc_page_idx: int,
    max_checks: int = OFFSET_MAX_CHECKS,
) -> int:
    """Compute the offset between printed page numbers and PDF physical pages.

    For the first `max_checks` level-2 (article) entries, search for the title
    substring across the whole document.  Each hit gives a candidate offset
    (PDF 1-based page - printed page).  The mode (most common) offset is returned.
    If insufficient samples, returns 0.
    """
    from collections import Counter

    offsets: list[int] = []
    checked = 0

    for entry in toc_items:
        if entry[0] != 2:  # only article-level entries
            continue
        _, title, printed_page = entry
        search_term = _extract_search_term(title)
        if len(search_term) < 4:
            continue

        # Search across all pages, skipping the TOC page itself (which
        # contains every title and would produce spurious offsets).  Collect
        # all hit pages, then pick the first one that is NOT the TOC page.
        best_hit: Optional[int] = None
        for pidx in range(doc.page_count):
            if pidx == toc_page_idx:
                continue  # skip TOC page — it contains all titles
            hits = doc[pidx].search_for(search_term)
            if hits:
                best_hit = pidx
                break

        if best_hit is not None:
            pdf_page = best_hit + 1  # 1-based
            offsets.append(pdf_page - printed_page)

        checked += 1
        if checked >= max_checks:
            break

    if not offsets:
        log.info("compute_page_offset: no search hits — defaulting to offset=0")
        return 0

    # Most common offset.
    counter = Counter(offsets)
    offset, count = counter.most_common(1)[0]
    log.info(
        "compute_page_offset: offset=%s (from %s hits, %s unique offsets: %s)",
        offset,
        len(offsets),
        len(counter),
        dict(counter),
    )
    return offset


# --------------------------------------------------------------------------- #
# 6. Write outline (PDF bookmarks)
# --------------------------------------------------------------------------- #


def write_toc(doc: fitz.Document, toc_items: list[list], offset: int = 0) -> None:
    """Write TOC entries as PDF outline bookmarks via `doc.set_toc()`.

    Pages are clamped to [1, doc.page_count].  Out-of-range entries are logged
    at WARNING level.
    """
    clamped: list[list] = []
    for level, title, printed_page in toc_items:
        page = max(1, printed_page + offset)
        if page > doc.page_count:
            log.warning(
                "write_toc: page %s (printed %s + offset %s) exceeds doc page_count %s; clamping",
                page,
                printed_page,
                offset,
                doc.page_count,
            )
            page = doc.page_count
        clamped.append([level, title, page])

    doc.set_toc(clamped)
    log.info("write_toc: wrote %s outline entries (offset=%s)", len(clamped), offset)


# --------------------------------------------------------------------------- #
# 7. Verify TOC alignment
# --------------------------------------------------------------------------- #


def verify_toc(
    doc: fitz.Document,
    toc_items: list[list],
    offset: int,
    sample_count: int = VERIFY_SAMPLE_COUNT,
) -> bool:
    """Spot-check that TOC targets align with actual page content.

    For up to `sample_count` level-2 entries, search for the title substring
    on the target page.  Returns True (always; non-blocking) — mismatches are
    logged at WARNING level for debugging.
    """
    checked = 0
    misses = 0

    for entry in toc_items:
        if entry[0] != 2:
            continue
        _, title, printed_page = entry
        target_page = printed_page + offset
        # 0-based index, clamp.
        pidx = max(0, min(target_page - 1, doc.page_count - 1))

        search_term = _extract_search_term(title)
        if len(search_term) < 4:
            continue

        hits = doc[pidx].search_for(search_term)
        if not hits:
            # Also try neighbouring pages (±1) in case offset is slightly off.
            found_nearby = False
            for delta in (-1, 1):
                neighbour = pidx + delta
                if 0 <= neighbour < doc.page_count:
                    if doc[neighbour].search_for(search_term):
                        log.warning(
                            "verify_toc: '%s' found on p%s but TOC says p%s (offset suggests p%s)",
                            search_term,
                            neighbour + 1,
                            printed_page,
                            target_page,
                        )
                        found_nearby = True
                        break
            if not found_nearby:
                misses += 1
                log.warning(
                    "verify_toc: '%s' NOT found on p%s (printed %s + offset %s → target %s)",
                    search_term,
                    target_page,
                    printed_page,
                    offset,
                    target_page,
                )

        checked += 1
        if checked >= sample_count:
            break

    if misses:
        log.warning("verify_toc: %s/%s entries had alignment issues", misses, checked)
    else:
        log.info("verify_toc: all %s checked entries aligned", checked)

    return True  # never block — informational only


# --------------------------------------------------------------------------- #
# 8. Main entry point
# --------------------------------------------------------------------------- #


def process_toc(
    ocr_pdf_path: str,
    *,
    api_key: Optional[str] = None,
    model: str = "deepseek-r1",
    max_toc_pages: int = TOC_MAX_PAGES,
) -> dict:
    """Run the complete TOC pipeline on an OCR'd PDF file.

    Opens the PDF, detects the printed TOC page, parses it (via LLM or
    regex fallback), computes the printed→physical page offset, writes the
    outline bookmarks, saves the file in-place, and spot-checks alignment.

    Parameters
    ----------
    ocr_pdf_path : str
        Path to the OCR'd PDF (local temp file).  Modified in-place by
        `set_toc()` + `doc.save()` — this is NOT the original scan.
    api_key : str | None
        r1 / Qwen3.5-397B-A17B API key.  If absent (or falsy), skips the LLM
        path and uses the regex fallback for TOC parsing.
    model : str
        r1 / Qwen3.5-397B-A17B model ID for the multimodal TOC extraction.
    max_toc_pages : int
        Number of leading pages to scan for TOC indicators.

    Returns
    -------
    dict
        {
            "has_toc": bool,
            "toc_items": list[list] | None,
            "toc_page": int | None,      # 0-based page index or None
            "error": str | None,         # non-fatal; does NOT block the OCR job
        }

    Never raises — all exceptions are caught and reflected in `error`.
    """
    result: dict[str, Any] = {
        "has_toc": False,
        "toc_items": None,
        "toc_page": None,
        "error": None,
    }

    try:
        doc = fitz.open(ocr_pdf_path)
    except Exception as exc:
        result["error"] = f"TOC: cannot open PDF: {exc}"
        log.warning("process_toc: %s", result["error"])
        return result

    try:
        # ── 1. Detect TOC page ──────────────────────────────────────────
        toc_page = detect_toc_page(doc, max_pages=max_toc_pages)
        if toc_page is None:
            result["error"] = "TOC: no TOC page detected"
            log.info("process_toc: %s", result["error"])
            return result
        result["toc_page"] = toc_page

        # ── 2. Parse TOC entries (LLM → fallback) ───────────────────────
        toc_items: Optional[list[list]] = None

        if api_key:
            try:
                png_bytes = render_page_png(doc, toc_page)
                toc_items = parse_toc_via_llm(png_bytes, api_key=api_key, model=model)
            except Exception as exc:
                log.warning("process_toc: LLM path failed, trying fallback: %s", exc)
                toc_items = None  # force fallback below

        # Fallback when no API key or LLM failed.
        if toc_items is None:
            try:
                toc_items = parse_toc_fallback(doc, toc_page)
            except Exception as exc:
                result["error"] = f"TOC: fallback parse failed: {exc}"
                log.warning("process_toc: %s", result["error"])
                return result

        if not toc_items:
            result["error"] = "TOC: no entries extracted"
            log.info("process_toc: %s", result["error"])
            return result

        # ── 3. Compute page offset ──────────────────────────────────────
        try:
            offset = compute_page_offset(toc_items, doc, toc_page)
        except Exception as exc:
            log.warning("process_toc: offset computation failed, defaulting to 0: %s", exc)
            offset = 0

        # ── 4. Write outline bookmarks ──────────────────────────────────
        try:
            write_toc(doc, toc_items, offset=offset)
        except Exception as exc:
            result["error"] = f"TOC: write_toc failed: {exc}"
            log.warning("process_toc: %s", result["error"])
            return result

        # ── 5. Save the modified PDF in-place ───────────────────────────
        try:
            doc.save(ocr_pdf_path, garbage=4, deflate=True)
        except Exception as exc:
            result["error"] = f"TOC: save failed: {exc}"
            log.warning("process_toc: %s", result["error"])
            return result

        # ── 6. Spot-check alignment (informational, never blocking) ─────
        try:
            verify_toc(doc, toc_items, offset)
        except Exception as exc:
            log.warning("process_toc: verify_toc failed (non-blocking): %s", exc)

        # ── Success ─────────────────────────────────────────────────────
        result["has_toc"] = True
        result["toc_items"] = toc_items
        log.info("process_toc: success — %s outline entries written", len(toc_items))

    except Exception as exc:
        # Catch-all: any unanticipated error in the pipeline.
        result["error"] = f"TOC: unexpected error: {exc}"
        log.warning("process_toc: %s", result["error"])
    finally:
        try:
            doc.close()
        except Exception:
            pass

    return result


# --------------------------------------------------------------------------- #
# Convenience: directly usable from worker.py
# --------------------------------------------------------------------------- #

if __name__ == "__main__":
    # Quick smoke-test: requires a real OCR'd PDF and (optionally) R1_API_KEY.
    import sys

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [toc] %(message)s")

    path = sys.argv[1] if len(sys.argv) > 1 else "/tmp/ocr_out.pdf"
    key = os.environ.get("R1_API_KEY")
    res = process_toc(path, api_key=key)
    print(json.dumps({k: v if k != "toc_items" else f"<{len(v) if v else 0} entries>" for k, v in res.items()}, indent=2))
