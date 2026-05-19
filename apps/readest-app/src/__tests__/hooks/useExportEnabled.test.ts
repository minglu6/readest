import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

import { useExportEnabled } from '@/hooks/useExportEnabled';

afterEach(() => cleanup());

describe('useExportEnabled', () => {
  it('returns false matching the helper', () => {
    const { result } = renderHook(() => useExportEnabled());
    expect(result.current).toBe(false);
  });
});
