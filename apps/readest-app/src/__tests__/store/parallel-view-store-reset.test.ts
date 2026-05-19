import { describe, test, expect, beforeEach } from 'vitest';
import { useParallelViewStore } from '@/store/parallelViewStore';

beforeEach(() => {
  useParallelViewStore.setState({ parallelViews: [] });
});

describe('parallelViewStore.resetParallelView', () => {
  test('clears all parallel groups', () => {
    useParallelViewStore.getState().setParallel(['a', 'b']);
    useParallelViewStore.getState().setParallel(['c', 'd']);
    expect(useParallelViewStore.getState().parallelViews).toHaveLength(2);

    useParallelViewStore.getState().resetParallelView();

    expect(useParallelViewStore.getState().parallelViews).toEqual([]);
  });

  test('is idempotent on already-empty store', () => {
    useParallelViewStore.getState().resetParallelView();
    useParallelViewStore.getState().resetParallelView();
    expect(useParallelViewStore.getState().parallelViews).toEqual([]);
  });
});
