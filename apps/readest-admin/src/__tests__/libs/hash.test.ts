import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../../libs/hash';

describe('sha256Hex', () => {
  it('produces the canonical empty-string digest', () => {
    expect(sha256Hex(new Uint8Array())).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('is deterministic for the same content', () => {
    const buf = new TextEncoder().encode('hello, sungrow');
    expect(sha256Hex(buf)).toBe(sha256Hex(buf));
  });

  it('differs for different content', () => {
    const a = new TextEncoder().encode('a');
    const b = new TextEncoder().encode('b');
    expect(sha256Hex(a)).not.toBe(sha256Hex(b));
  });
});
