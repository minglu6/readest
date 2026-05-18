/**
 * Display formatters — pure functions that turn DB primitives into the
 * Chinese surface strings rendered by `apps/readest-admin` views.
 *
 * Keep this layer below the components so multiple pages can reuse the same
 * conversion (e.g. books list cell and detail-page `<dl>` both show the
 * same "12.4 MB" string).
 */

/**
 * Convert a byte count into a human-readable `1.23 MB`-style string.
 *
 * Uses the SI 1024 ladder (B / KB / MB / GB) — the enterprise library is
 * file storage, not network throughput, so 1024 is the user expectation.
 *
 * - Negatives or NaN render as `—`
 * - 0 renders as `0 B`
 * - Two decimal places under 100, one under 1000, then drops to whole numbers
 *   so the column stays under ~7 chars wide
 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '—';
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const display =
    value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return `${display} ${units[unit]}`;
}

/**
 * Format an ISO-8601 timestamp (or `Date`) into a `YYYY-MM-DD HH:mm` Chinese
 * locale string. We deliberately avoid `Date.toLocaleString('zh-CN')` because
 * its output format depends on the host platform/runtime; the column header
 * promises a stable shape so we hand-roll it.
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `${y}-${m}-${d} ${hh}:${mm}`;
}
