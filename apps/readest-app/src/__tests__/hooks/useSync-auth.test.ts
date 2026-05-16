/**
 * Regression tests for `isAuthErrorMessage` — the heuristic that decides
 * whether `useSync` should redirect the user back to the SSO login page
 * on a sync failure. Behaviour restored in PR2 of the
 * `05-14-sso-identity-supabase-auth-sync-ai-stripe` task.
 *
 * Contract: only sync failures that surface as `"Not authenticated"`
 * should kick the user out. Supabase JWS errors, network timeouts, and
 * other transient failures must stay visible without forcing a navigate.
 */
import { describe, expect, test } from 'vitest';

import { isAuthErrorMessage } from '@/hooks/useSync';

describe('isAuthErrorMessage', () => {
  test('matches the legacy SyncClient envelope', () => {
    expect(isAuthErrorMessage('Failed to pull changes: Not authenticated')).toBe(true);
    expect(isAuthErrorMessage('Failed to push changes: Not authenticated')).toBe(true);
  });

  test('matches the ReplicaSyncClient SyncError message verbatim', () => {
    expect(isAuthErrorMessage('Not authenticated')).toBe(true);
  });

  test('does NOT match Supabase JWS / postgrest errors', () => {
    expect(isAuthErrorMessage('JWSError JWSInvalidSignature')).toBe(false);
    expect(isAuthErrorMessage('JWT expired')).toBe(false);
    expect(isAuthErrorMessage('PGRST301: JWT was rejected')).toBe(false);
  });

  test('does NOT match arbitrary network / 5xx errors', () => {
    expect(isAuthErrorMessage('Network request failed')).toBe(false);
    expect(isAuthErrorMessage('Failed to pull changes: 500 Internal Server Error')).toBe(false);
  });

  test('returns false on undefined / empty strings', () => {
    expect(isAuthErrorMessage(undefined)).toBe(false);
    expect(isAuthErrorMessage('')).toBe(false);
  });
});
