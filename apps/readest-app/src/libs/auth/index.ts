import { SungrowSSOProvider } from './SungrowSSOProvider';
import type { AuthProvider } from '@/types/auth';

/**
 * SungrowSSOProvider is now the only auth provider. We keep this factory
 * (and the `AuthProvider` interface in `@/types/auth`) as a thin indirection
 * so call sites read `getAuthProvider()` instead of newing the class
 * directly — easier to mock in tests, easier to find via grep, and a small
 * insurance policy against the readest upstream re-introducing alternate
 * providers in a future merge.
 *
 * NOTE: the `NEXT_PUBLIC_AUTH_PROVIDER` env var is intentionally NOT read
 * anymore. The PRD (ADR-5) collapses the union to a single value, so any
 * value other than `sungrow` would be a configuration error. We just
 * always return the Sungrow provider.
 */
let instance: SungrowSSOProvider | null = null;

export const getAuthProvider = (): AuthProvider => {
  if (!instance) instance = new SungrowSSOProvider();
  return instance;
};

/**
 * Test-only helper: reset the cached provider so the next `getAuthProvider`
 * call re-instantiates the SSO provider. Test files use this when they need
 * to re-stub env vars between cases.
 */
export const __resetAuthProviderForTests = (): void => {
  instance = null;
};

export type { AuthProvider, AuthProviderId } from '@/types/auth';
