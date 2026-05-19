import { describe, expect, it } from 'vitest';

import { isExportEnabled } from '@/helpers/export';

describe('isExportEnabled', () => {
  it('returns false in the MVP iSungrow private deployment', () => {
    // Hardcoded `false` per PRD — if this assertion ever needs to flip,
    // the change must come with the corresponding admin/settings plumbing.
    expect(isExportEnabled()).toBe(false);
  });

  it('is a plain function (no React hook semantics) so service-layer code can call it', () => {
    expect(typeof isExportEnabled).toBe('function');
    // Calling it outside of a React render must not throw.
    expect(() => isExportEnabled()).not.toThrow();
  });
});
