import type { AuthProvider, AuthProviderId } from '@/types/auth';
import { MockAuthProvider } from './MockAuthProvider';
import { SupabaseAuthProvider } from './SupabaseAuthProvider';
import { SungrowSSOProvider } from './SungrowSSOProvider';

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
 *  - `sungrow`  → SungrowSSOProvider (iSungrow OAuth2 authorization-code flow)
 */
export const getAuthProvider = (): AuthProvider => {
  if (instance) return instance;
  const id = resolveProviderId();
  switch (id) {
    case 'mock':
      instance = new MockAuthProvider();
      return instance;
    case 'sungrow':
      instance = new SungrowSSOProvider();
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
