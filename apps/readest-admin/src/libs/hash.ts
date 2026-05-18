import { createHash } from 'node:crypto';

/**
 * Compute SHA-256 of a binary blob and return its lowercase hex digest.
 * Hash dedupe: same content → same key, regardless of upload metadata.
 */
export function sha256Hex(data: Uint8Array | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}
