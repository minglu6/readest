import type { AuthProvider, AuthProviderId } from '@/types/auth';
import { MockAuthProvider } from './MockAuthProvider';
import { SungrowSSOProvider } from './SungrowSSOProvider';

const resolveProviderId = (): AuthProviderId => {
  const raw = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  if (raw === 'sungrow') return 'sungrow';
  // Default to `mock` so a forgotten env var lands developers on the safe local
  // dev login rather than silently routing to a real SSO portal.
  return 'mock';
};

let instance: AuthProvider | null = null;

/**
 * Returns the singleton AuthProvider chosen by `NEXT_PUBLIC_AUTH_PROVIDER`.
 *  - `mock`     → MockAuthProvider (local dev without SSO, default)
 *  - `sungrow`  → SungrowSSOProvider (iSungrow OAuth2 authorization-code flow)
 */
export const getAuthProvider = (): AuthProvider => {
  if (instance) return instance;
  const id = resolveProviderId();
  switch (id) {
    case 'sungrow':
      instance = new SungrowSSOProvider();
      return instance;
    case 'mock':
    default:
      instance = new MockAuthProvider();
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
