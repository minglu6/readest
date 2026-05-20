/**
 * Tests for `useScheduledSync` — the on-visibility + periodic library
 * pull scheduler shipped with the readonly-deployment task.
 *
 * Covers AC-6 (visibility trigger), AC-7 (interval trigger), AC-8
 * (debounce), and cleanup-on-unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

import { useScheduledSync } from '@/app/library/hooks/useScheduledSync';

const dispatchVisibilityChange = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useScheduledSync', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it('triggers pullLibrary once after the 10-minute interval', () => {
    const pullLibrary = vi.fn();
    renderHook(() => useScheduledSync(pullLibrary));

    expect(pullLibrary).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10 * 60 * 1000);
    });

    expect(pullLibrary).toHaveBeenCalledTimes(1);
  });

  it('triggers pullLibrary when the tab becomes visible', () => {
    const pullLibrary = vi.fn();
    renderHook(() => useScheduledSync(pullLibrary));

    act(() => {
      dispatchVisibilityChange('visible');
    });

    expect(pullLibrary).toHaveBeenCalledTimes(1);
  });

  it('does not trigger pullLibrary when the tab becomes hidden', () => {
    const pullLibrary = vi.fn();
    renderHook(() => useScheduledSync(pullLibrary));

    act(() => {
      dispatchVisibilityChange('hidden');
    });

    expect(pullLibrary).not.toHaveBeenCalled();
  });

  it('debounces two triggers within 60s into a single pullLibrary call', () => {
    const pullLibrary = vi.fn();
    renderHook(() => useScheduledSync(pullLibrary));

    act(() => {
      dispatchVisibilityChange('visible');
    });
    expect(pullLibrary).toHaveBeenCalledTimes(1);

    // Second trigger ~30s later — still within the 60s debounce window.
    act(() => {
      vi.advanceTimersByTime(30 * 1000);
      dispatchVisibilityChange('visible');
    });

    expect(pullLibrary).toHaveBeenCalledTimes(1);
  });

  it('allows a second pullLibrary after the debounce window elapses', () => {
    const pullLibrary = vi.fn();
    renderHook(() => useScheduledSync(pullLibrary));

    act(() => {
      dispatchVisibilityChange('visible');
    });
    expect(pullLibrary).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(61 * 1000);
      dispatchVisibilityChange('visible');
    });
    expect(pullLibrary).toHaveBeenCalledTimes(2);
  });

  it('removes listeners and clears interval on unmount', () => {
    const pullLibrary = vi.fn();
    const { unmount } = renderHook(() => useScheduledSync(pullLibrary));

    unmount();

    // After unmount, neither visibility-change nor an elapsed interval
    // should produce any more calls.
    act(() => {
      dispatchVisibilityChange('visible');
      vi.advanceTimersByTime(11 * 60 * 1000);
    });

    expect(pullLibrary).not.toHaveBeenCalled();
  });

  it('does not register any listener when pullLibrary is null', () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    renderHook(() => useScheduledSync(null));
    const visibilityRegistrations = addSpy.mock.calls.filter(
      ([type]) => type === 'visibilitychange',
    );
    expect(visibilityRegistrations).toHaveLength(0);
    addSpy.mockRestore();
  });
});
