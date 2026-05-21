/**
 * Tests for `libs/syncLogger.ts` — P5 structured-logging helper.
 *
 * Coverage:
 *
 *   A. `info` level → routes to `console.log` with a JSON line that includes
 *      level / module / action / ts / payload fields.
 *   B. `warn` level → routes to `console.warn` (alerting tools key off stderr).
 *   C. `error` level → routes to `console.error` (same reason).
 *
 * Each test parses the emitted JSON so a future field-order / formatting
 * change won't false-positive — we assert on field VALUES, not on the literal
 * string. ISO timestamp is checked via `Date.parse` round-trip rather than
 * a literal substring so the test isn't time-sensitive.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { logSyncEvent } from '@/libs/syncLogger';

let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('logSyncEvent', () => {
  it('A. info → console.log with JSON line (level, module, action, ts, payload merged)', () => {
    logSyncEvent('info', 'tick', { metrics: { fannedOut: 3, succeeded: 2 } });

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    const [raw] = logSpy.mock.calls[0]!;
    expect(typeof raw).toBe('string');
    const parsed = JSON.parse(raw as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('info');
    expect(parsed['module']).toBe('syncWorker');
    expect(parsed['action']).toBe('tick');
    expect(parsed['metrics']).toEqual({ fannedOut: 3, succeeded: 2 });
    // ts is a valid ISO timestamp the logger emitted at call time.
    expect(typeof parsed['ts']).toBe('string');
    expect(Number.isFinite(Date.parse(parsed['ts'] as string))).toBe(true);
  });

  it('B. warn → console.warn with JSON line (and not console.log/error)', () => {
    logSyncEvent('warn', 'backfillUserNotRegistered', { userNo: 'u-ghost' });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    const [raw] = warnSpy.mock.calls[0]!;
    const parsed = JSON.parse(raw as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('warn');
    expect(parsed['action']).toBe('backfillUserNotRegistered');
    expect(parsed['userNo']).toBe('u-ghost');
    expect(parsed['module']).toBe('syncWorker');
  });

  it('C. error → console.error with JSON line (and not console.log/warn)', () => {
    logSyncEvent('error', 'triggerSyncTickFailed', {
      bookId: 'book-7',
      error: 'supabase exploded',
    });

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    const [raw] = errorSpy.mock.calls[0]!;
    const parsed = JSON.parse(raw as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('error');
    expect(parsed['action']).toBe('triggerSyncTickFailed');
    expect(parsed['bookId']).toBe('book-7');
    expect(parsed['error']).toBe('supabase exploded');
  });

  it('default payload (omitted) still emits a valid JSON line', () => {
    logSyncEvent('info', 'tickEmpty');
    expect(logSpy).toHaveBeenCalledTimes(1);
    const [raw] = logSpy.mock.calls[0]!;
    const parsed = JSON.parse(raw as string) as Record<string, unknown>;
    expect(parsed['action']).toBe('tickEmpty');
    expect(parsed['level']).toBe('info');
  });
});
