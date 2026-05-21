/**
 * P5 — structured logging helper for the admin sync worker / trigger layer.
 *
 * Why this exists:
 *
 *   - Free-form `console.log('[syncWorker] tick', metrics)` output is hard
 *     to aggregate / grep in log shipping pipelines (Datadog, Loki, CloudWatch).
 *     Switching to a single JSON line per event lets ops `jq` / search by
 *     `action`, `level`, or any payload field.
 *   - Level routing matters: `error` → `console.error`, `warn` → `console.warn`,
 *     everything else → `console.log`. Mobile / serverless hosts split stderr
 *     vs stdout differently and alerting tools often key off `console.error`.
 *
 * Output shape:
 *
 *   ```json
 *   { "level": "info", "module": "syncWorker", "action": "tick",
 *     "ts": "2026-05-21T12:00:00.000Z", ...payload }
 *   ```
 *
 * Field rules:
 *
 *   - `module` is hardcoded `"syncWorker"` — every caller in P5 lives in the
 *     sync worker / trigger layer. If we add a second module later, add a
 *     `module` arg; until then the literal keeps call sites concise.
 *   - `payload` is spread last so callers can override `module` / `action` if
 *     they ever need to (no current caller does).
 *   - `ts` uses ISO 8601 with millisecond precision — what log shippers expect.
 */
type Level = 'info' | 'warn' | 'error';

export function logSyncEvent(
  level: Level,
  action: string,
  payload: Record<string, unknown> = {},
): void {
  const line = {
    level,
    module: 'syncWorker',
    action,
    ts: new Date().toISOString(),
    ...payload,
  };
  const serialized = JSON.stringify(line);
  if (level === 'error') console.error(serialized);
  else if (level === 'warn') console.warn(serialized);
  else console.log(serialized);
}
