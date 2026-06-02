/**
 * Tests for the reading-timer session helpers on readerStore (Epic C1):
 * startReadingSession / accumulateReadingTime / touchReadingActivity /
 * clearReadingSession + getReadingSession.
 *
 * A minimal viewState is seeded directly via setState so we don't need to drive
 * the full async initViewState pipeline.
 */
import { describe, test, expect, beforeEach } from 'vitest';
import { useReaderStore } from '@/store/readerStore';

const KEY = 'bookhash-view1';

const seedViewState = (key: string) => {
  useReaderStore.setState((state) => ({
    viewStates: {
      ...state.viewStates,
      [key]: {
        key,
        view: null,
        viewerKey: '',
        isPrimary: true,
        loading: false,
        inited: true,
        error: null,
        progress: null,
        ribbonVisible: false,
        ttsEnabled: false,
        syncing: false,
        gridInsets: null,
        previewMode: false,
        viewSettings: null,
      },
    },
  }));
};

beforeEach(() => {
  useReaderStore.setState({ viewStates: {}, bookKeys: [], hoveredBookKey: null });
});

describe('readerStore reading-session helpers', () => {
  test('startReadingSession initialises an empty session', () => {
    seedViewState(KEY);
    useReaderStore.getState().startReadingSession(KEY, 1_000);
    const session = useReaderStore.getState().getReadingSession(KEY);
    expect(session).toEqual({ startedAt: 1_000, accumulatedMs: 0, lastActivityAt: 1_000 });
  });

  test('accumulateReadingTime adds active time and advances lastActivityAt', () => {
    seedViewState(KEY);
    const store = useReaderStore.getState();
    store.startReadingSession(KEY, 1_000);
    store.accumulateReadingTime(KEY, 10_000, 11_000);
    store.accumulateReadingTime(KEY, 10_000, 21_000);
    const session = useReaderStore.getState().getReadingSession(KEY);
    expect(session?.accumulatedMs).toBe(20_000);
    expect(session?.lastActivityAt).toBe(21_000);
    // startedAt is preserved across accumulation.
    expect(session?.startedAt).toBe(1_000);
  });

  test('accumulateReadingTime clamps negative deltas to 0', () => {
    seedViewState(KEY);
    const store = useReaderStore.getState();
    store.startReadingSession(KEY, 0);
    store.accumulateReadingTime(KEY, -500, 100);
    expect(useReaderStore.getState().getReadingSession(KEY)?.accumulatedMs).toBe(0);
  });

  test('touchReadingActivity bumps lastActivityAt without accumulating', () => {
    seedViewState(KEY);
    const store = useReaderStore.getState();
    store.startReadingSession(KEY, 1_000);
    store.accumulateReadingTime(KEY, 5_000, 6_000);
    store.touchReadingActivity(KEY, 30_000);
    const session = useReaderStore.getState().getReadingSession(KEY);
    expect(session?.accumulatedMs).toBe(5_000); // unchanged
    expect(session?.lastActivityAt).toBe(30_000);
  });

  test('clearReadingSession removes the session', () => {
    seedViewState(KEY);
    const store = useReaderStore.getState();
    store.startReadingSession(KEY, 1_000);
    store.clearReadingSession(KEY);
    expect(useReaderStore.getState().getReadingSession(KEY)).toBeNull();
  });

  test('helpers no-op safely on an unknown / unseeded key', () => {
    const store = useReaderStore.getState();
    expect(() => {
      store.startReadingSession('missing-key', 1);
      store.accumulateReadingTime('missing-key', 100, 2);
      store.touchReadingActivity('missing-key', 3);
      store.clearReadingSession('missing-key');
    }).not.toThrow();
    expect(useReaderStore.getState().getReadingSession('missing-key')).toBeNull();
  });

  test('sessions for different views are independent', () => {
    seedViewState('a-1');
    seedViewState('b-1');
    const store = useReaderStore.getState();
    store.startReadingSession('a-1', 0);
    store.startReadingSession('b-1', 0);
    store.accumulateReadingTime('a-1', 1_000, 1_000);
    expect(useReaderStore.getState().getReadingSession('a-1')?.accumulatedMs).toBe(1_000);
    expect(useReaderStore.getState().getReadingSession('b-1')?.accumulatedMs).toBe(0);
  });
});
