import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';

import { useImportEnabled } from '@/hooks/useImportEnabled';

afterEach(() => cleanup());

describe('useImportEnabled', () => {
  it('returns true matching the helper (hybrid model — user import enabled)', () => {
    const { result } = renderHook(() => useImportEnabled());
    expect(result.current).toBe(true);
  });
});
