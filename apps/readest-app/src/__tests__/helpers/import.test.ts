import { describe, expect, it } from 'vitest';

import { isImportEnabled } from '@/helpers/import';

describe('isImportEnabled', () => {
  it('returns true in the iSungrow hybrid deployment (users may import own books)', () => {
    // Hardcoded `true`: end users can now import their own ebooks alongside the
    // admin 书库. Admin books stay clean because the per-book cloud-transfer UI
    // and the private badge are gated on PROVENANCE (book.isUserImported), not
    // on this flag. If this ever becomes runtime-configurable it should read an
    // admin/settings value here.
    expect(isImportEnabled()).toBe(true);
  });

  it('is a plain function (no React hook semantics) so service-layer code can call it', () => {
    expect(typeof isImportEnabled).toBe('function');
    // Calling it outside of a React render must not throw.
    expect(() => isImportEnabled()).not.toThrow();
  });
});
