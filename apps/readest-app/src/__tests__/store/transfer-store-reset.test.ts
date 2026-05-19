import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import { useTransferStore } from '@/store/transferStore';

const TRANSFER_QUEUE_KEY = 'readest_transfer_queue';

beforeEach(() => {
  useTransferStore.setState({
    transfers: {},
    isQueuePaused: false,
    isTransferQueueOpen: false,
    activeCount: 0,
  });
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(TRANSFER_QUEUE_KEY);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('transferStore.resetTransfers', () => {
  test('clears all transfers, queue paused flag, and persisted localStorage', () => {
    useTransferStore.getState().addTransfer('hash1', 'Book 1', 'download');
    useTransferStore.getState().addTransfer('hash2', 'Book 2', 'upload');
    useTransferStore.getState().pauseQueue();
    localStorage.setItem(
      TRANSFER_QUEUE_KEY,
      JSON.stringify({ transfers: useTransferStore.getState().transfers, isQueuePaused: true }),
    );

    useTransferStore.getState().resetTransfers();

    expect(useTransferStore.getState().transfers).toEqual({});
    expect(useTransferStore.getState().isQueuePaused).toBe(false);
    expect(useTransferStore.getState().activeCount).toBe(0);
    expect(localStorage.getItem(TRANSFER_QUEUE_KEY)).toBeNull();
  });

  test('is idempotent on already-empty store', () => {
    useTransferStore.getState().resetTransfers();
    useTransferStore.getState().resetTransfers();
    expect(useTransferStore.getState().transfers).toEqual({});
    expect(localStorage.getItem(TRANSFER_QUEUE_KEY)).toBeNull();
  });

  test('does not throw when localStorage is unavailable (SSR path)', () => {
    // Spy and force removeItem to throw — simulates restricted environments.
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    useTransferStore.getState().addTransfer('h', 'B', 'download');
    expect(() => useTransferStore.getState().resetTransfers()).not.toThrow();
    expect(useTransferStore.getState().transfers).toEqual({});
    spy.mockRestore();
  });
});
