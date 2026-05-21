/**
 * Tests for `libs/syncTrigger.ts` — the P3 fire-and-forget push trigger
 * called from POST `/api/admin/books` and PUT `/api/admin/books/:id`.
 *
 * What we verify:
 *
 *   A. The helper forwards `bookId` to `runSyncTick({ bookId })`.
 *   B. The helper returns synchronously (`void`) even while the underlying
 *      `runSyncTick` promise is still pending — i.e. the HTTP response that
 *      called us is not blocked.
 *   C. A `runSyncTick` rejection is caught and logged via `console.error`;
 *      it MUST NOT surface as an unhandled rejection (which would crash the
 *      Node process in production) and MUST NOT throw to the caller.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/libs/syncWorker', () => ({
  runSyncTick: vi.fn(),
  runBookDeletionSync: vi.fn(),
  runDepartmentsChangeSync: vi.fn(),
}));

import { runBookDeletionSync, runDepartmentsChangeSync, runSyncTick } from '@/libs/syncWorker';
import {
  triggerDepartmentsChangeAsync,
  triggerSyncDeleteAsync,
  triggerSyncTickAsync,
} from '@/libs/syncTrigger';

const runSyncTickMock = vi.mocked(runSyncTick);
const runBookDeletionSyncMock = vi.mocked(runBookDeletionSync);
const runDepartmentsChangeSyncMock = vi.mocked(runDepartmentsChangeSync);

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('triggerSyncTickAsync', () => {
  it('A. forwards the bookId to runSyncTick', () => {
    runSyncTickMock.mockResolvedValueOnce({
      fannedOut: 0,
      succeeded: 0,
      failed: 0,
      dlqEntries: 0,
      dlqRetries: 0,
    });
    triggerSyncTickAsync('book-42');
    expect(runSyncTickMock).toHaveBeenCalledTimes(1);
    expect(runSyncTickMock).toHaveBeenCalledWith({ bookId: 'book-42' });
  });

  it('B. returns void synchronously even when runSyncTick is pending', () => {
    // Never-resolving promise: simulates a slow Supabase fan-out.
    runSyncTickMock.mockReturnValueOnce(
      new Promise(() => {
        /* never resolves */
      }),
    );
    const result = triggerSyncTickAsync('book-1');
    expect(result).toBeUndefined();
  });

  it('C. runSyncTick rejection is caught + logged, never propagated', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('supabase exploded');
    runSyncTickMock.mockRejectedValueOnce(boom);

    // Must not throw at the call site.
    expect(() => triggerSyncTickAsync('book-7')).not.toThrow();

    // Flush the queued microtasks so the .catch handler runs.
    // (vi.useFakeTimers + advanceTimersByTime won't drain microtasks here;
    // a plain awaited Promise resolve is the canonical flush.)
    await Promise.resolve();
    await Promise.resolve();

    // P5: logSyncEvent emits a single JSON-serialised string with level=error,
    // action=triggerSyncTickFailed, plus bookId + error fields.
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [line] = errorSpy.mock.calls[0]!;
    expect(typeof line).toBe('string');
    const parsed = JSON.parse(line as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('error');
    expect(parsed['action']).toBe('triggerSyncTickFailed');
    expect(parsed['module']).toBe('syncWorker');
    expect(parsed['bookId']).toBe('book-7');
    expect(parsed['error']).toBe(boom.message);
    expect(typeof parsed['ts']).toBe('string');
  });
});

// =========================================================================
// P4 — triggerSyncDeleteAsync
// =========================================================================

describe('triggerSyncDeleteAsync', () => {
  it('forwards the bookHash to runBookDeletionSync', () => {
    runBookDeletionSyncMock.mockResolvedValueOnce({ booksDeleted: 3 });
    triggerSyncDeleteAsync('hash-abc');
    expect(runBookDeletionSyncMock).toHaveBeenCalledTimes(1);
    expect(runBookDeletionSyncMock).toHaveBeenCalledWith('hash-abc');
  });

  it('returns void synchronously even when runBookDeletionSync is pending', () => {
    runBookDeletionSyncMock.mockReturnValueOnce(
      new Promise(() => {
        /* never resolves */
      }),
    );
    const result = triggerSyncDeleteAsync('hash-pending');
    expect(result).toBeUndefined();
  });

  it('runBookDeletionSync rejection is caught + logged, never propagated', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('supabase 500');
    runBookDeletionSyncMock.mockRejectedValueOnce(boom);

    expect(() => triggerSyncDeleteAsync('hash-fail')).not.toThrow();

    await Promise.resolve();
    await Promise.resolve();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [line] = errorSpy.mock.calls[0]!;
    expect(typeof line).toBe('string');
    const parsed = JSON.parse(line as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('error');
    expect(parsed['action']).toBe('triggerDeleteFailed');
    expect(parsed['module']).toBe('syncWorker');
    expect(parsed['bookHash']).toBe('hash-fail');
    expect(parsed['error']).toBe(boom.message);
  });
});

// =========================================================================
// P4 — triggerDepartmentsChangeAsync
// =========================================================================

describe('triggerDepartmentsChangeAsync', () => {
  it('forwards (bookId, oldDepts, newDepts) to runDepartmentsChangeSync', () => {
    runDepartmentsChangeSyncMock.mockResolvedValueOnce({
      added: 1,
      addedFailed: 0,
      removed: 1,
      removedFailed: 0,
    });
    triggerDepartmentsChangeAsync('book-42', ['HR'], ['ENG']);
    expect(runDepartmentsChangeSyncMock).toHaveBeenCalledTimes(1);
    expect(runDepartmentsChangeSyncMock).toHaveBeenCalledWith('book-42', ['HR'], ['ENG']);
  });

  it('handles null oldDepts / newDepts (initial set + clear-all cases)', () => {
    runDepartmentsChangeSyncMock.mockResolvedValueOnce({
      added: 0,
      addedFailed: 0,
      removed: 0,
      removedFailed: 0,
    });
    triggerDepartmentsChangeAsync('book-1', null, null);
    expect(runDepartmentsChangeSyncMock).toHaveBeenCalledWith('book-1', null, null);
  });

  it('returns void synchronously even when the underlying call is pending', () => {
    runDepartmentsChangeSyncMock.mockReturnValueOnce(
      new Promise(() => {
        /* never resolves */
      }),
    );
    const result = triggerDepartmentsChangeAsync('book-pending', null, ['HR']);
    expect(result).toBeUndefined();
  });

  it('runDepartmentsChangeSync rejection is caught + logged, never propagated', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('supabase exploded');
    runDepartmentsChangeSyncMock.mockRejectedValueOnce(boom);

    expect(() => triggerDepartmentsChangeAsync('book-fail', ['HR'], ['ENG'])).not.toThrow();

    await Promise.resolve();
    await Promise.resolve();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [line] = errorSpy.mock.calls[0]!;
    expect(typeof line).toBe('string');
    const parsed = JSON.parse(line as string) as Record<string, unknown>;
    expect(parsed['level']).toBe('error');
    expect(parsed['action']).toBe('triggerDepartmentsChangeFailed');
    expect(parsed['module']).toBe('syncWorker');
    expect(parsed['bookId']).toBe('book-fail');
    expect(parsed['error']).toBe(boom.message);
  });
});
