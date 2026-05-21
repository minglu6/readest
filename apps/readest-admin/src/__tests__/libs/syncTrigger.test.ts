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
}));

import { runSyncTick } from '@/libs/syncWorker';
import { triggerSyncTickAsync } from '@/libs/syncTrigger';

const runSyncTickMock = vi.mocked(runSyncTick);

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

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const [prefix, bookId, errArg] = errorSpy.mock.calls[0]!;
    expect(prefix).toContain('[syncTrigger]');
    expect(prefix).toContain('bookId=');
    expect(bookId).toBe('book-7');
    expect(errArg).toBe(boom);
  });
});
