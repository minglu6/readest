import type { AuthProvider, AuthProviderId } from '@/types/auth';
import { MockAuthProvider } from './MockAuthProvider';
import { SupabaseAuthProvider } from './SupabaseAuthProvider';

const resolveProviderId = (): AuthProviderId => {
  const raw = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  if (raw === 'mock') return 'mock';
  if (raw === 'sungrow') return 'sungrow';
  return 'supabase';
};

let instance: AuthProvider | null = null;

/**
 * Returns the singleton AuthProvider chosen by `NEXT_PUBLIC_AUTH_PROVIDER`.
 *  - `mock`     → MockAuthProvider (local dev without SSO)
 *  - `supabase` → SupabaseAuthProvider (default, preserves legacy behavior)
 *  - `sungrow`  → reserved; not implemented in this PR — falls back to Supabase
 *                 with a console warning until the Sungrow provider lands.
 */
export const getAuthProvider = (): AuthProvider => {
  if (instance) return instance;
  const id = resolveProviderId();
  switch (id) {
    case 'mock':
      instance = new MockAuthProvider();
      return instance;
    case 'sungrow':
      if (typeof window !== 'undefined') {
        console.warn(
          '[auth] NEXT_PUBLIC_AUTH_PROVIDER=sungrow set, but SungrowSSOProvider is not yet implemented. Falling back to Supabase.',
        );
      }
      instance = new SupabaseAuthProvider();
      return instance;
    case 'supabase':
    default:
      instance = new SupabaseAuthProvider();
      return instance;
  }
};

/**
 * Test-only helper: reset the cached provider so the next `getAuthProvider`
 * call re-reads `process.env`.
 */
export const __resetAuthProviderForTests = (): void => {
  instance = null;
};

export type { AuthProvider, AuthProviderId } from '@/types/auth';
