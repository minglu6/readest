import { MockAuthProvider } from './MockAuthProvider';
import { SungrowSSOProvider } from './SungrowSSOProvider';
import type { AuthProvider } from '@/types/auth';

/**
 * Auth provider factory.
 *
 * SungrowSSOProvider is the ONLY provider that can ever run in production
 * (ADR-5 collapses the union to a single value). We keep this factory (and the
 * `AuthProvider` interface in `@/types/auth`) as a thin indirection so call
 * sites read `getAuthProvider()` instead of newing the class directly — easier
 * to mock in tests, easier to find via grep, and a small insurance policy
 * against the readest upstream re-introducing alternate providers.
 *
 * ─────────────────────────── DEV-ONLY ESCAPE HATCH ───────────────────────────
 * To validate the user-facing app locally WITHOUT a live iSungrow SSO portal,
 * a `MockAuthProvider` (pure-localStorage mock session, no Supabase) can be
 * selected, but ONLY when BOTH of these are true:
 *
 *   1. `process.env.NODE_ENV !== 'production'`   (never in a prod build), AND
 *   2. `process.env.NEXT_PUBLIC_AUTH_PROVIDER === 'mock'` (explicit opt-in).
 *
 * PRODUCTION SAFETY: the `NODE_ENV !== 'production'` guard is the hard line.
 * Even if a prod deployment somehow had `NEXT_PUBLIC_AUTH_PROVIDER=mock` set,
 * the factory still returns the Sungrow provider — see the unit tests in
 * `src/__tests__/libs/auth/auth-provider-factory.test.ts` which assert exactly
 * this ("prod + mock flag → Sungrow"). Next.js statically inlines
 * `process.env.NODE_ENV`, so the mock branch is a provably-dead `false` in any
 * production build and never executes — `MockAuthProvider` is only ever
 * instantiated in a non-prod build that explicitly opts in via the flag.
 */
let instance: AuthProvider | null = null;

const shouldUseMockProvider = (): boolean =>
  process.env.NODE_ENV !== 'production' && process.env['NEXT_PUBLIC_AUTH_PROVIDER'] === 'mock';

export const getAuthProvider = (): AuthProvider => {
  if (instance) return instance;
  instance = shouldUseMockProvider() ? new MockAuthProvider() : new SungrowSSOProvider();
  return instance;
};

/**
 * Test-only helper: reset the cached provider so the next `getAuthProvider`
 * call re-evaluates the gating and re-instantiates. Test files use this when
 * they need to re-stub env vars between cases.
 */
export const __resetAuthProviderForTests = (): void => {
  instance = null;
};

export type { AuthProvider, AuthProviderId } from '@/types/auth';
