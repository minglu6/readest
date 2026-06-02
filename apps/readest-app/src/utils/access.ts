import { supabase } from '@/utils/supabase';
import { isWebAppPlatform } from '@/services/environment';
import { callParseJwt, validateSungrowEnv } from '@/libs/auth/sungrow-bff';
import {
  MOCK_DEV_TOKEN,
  MOCK_LOCALE,
  MOCK_USER_CODE,
  MOCK_USER_NO,
} from '@/libs/auth/mockIdentity';
import type { Identity } from '@/types/auth';

export const getAccessToken = async (): Promise<string | null> => {
  // In browser context there might be two instances of supabase one in the app route
  // and the other in the pages route, and they might have different sessions
  // making the access token invalid for API calls. In that case we should use localStorage.
  if (isWebAppPlatform()) {
    return localStorage.getItem('token') ?? null;
  }
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
};

export const getUserID = async (): Promise<string | null> => {
  if (isWebAppPlatform()) {
    const user = localStorage.getItem('user') ?? '{}';
    // The Identity stored under `user` has `userNo` (the canonical primary key
    // for sync/storage rows after the SSO migration) and `id` (a transitional
    // shim equal to `userCode`, kept for PostHog/UI identity). Prefer
    // `userNo` so callsites that route through `getUserID()` for DB-side
    // ownership land on the new primary key; fall back to `id` while the
    // shim is still present for telemetry.
    const parsed = JSON.parse(user);
    return parsed.userNo ?? parsed.id ?? null;
  }
  const { data } = await supabase.auth.getSession();
  return data?.session?.user?.id ?? null;
};

// ---------------------------------------------------------------------------
// Sungrow SSO server-side access-token verification (ADR-4)
// ---------------------------------------------------------------------------
//
// Every API route that previously called `supabase.auth.getUser(token)` now
// calls `verifySsoAccessToken(token)`. Implementation strategy:
//
//   - In-memory cache (`Map<token, { identity, expireAt }>`, TTL 300s) so
//     bursts of concurrent sync requests from one user only hit `/uaa/parseJwt`
//     once.
//   - Simple LRU cap (`MAX_CACHE_ENTRIES`) so the map can't grow unbounded
//     under traffic spikes — drop the oldest insertion when full.
//   - In-flight dedup (`Map<token, Promise<Identity | null>>`) so two routes
//     racing on the same token share one network call.
//
// These maps are module-singletons. In long-lived Node processes that means a
// real shared cache; on Cloudflare Workers each isolate gets its own copy
// (acceptable per ADR-4 — correctness is unaffected, only hit-rate).

const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  identity: Identity;
  expireAt: number;
}

const verifyCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<Identity | null>>();

const trimCacheIfNeeded = (): void => {
  if (verifyCache.size < MAX_CACHE_ENTRIES) return;
  // `Map` keeps insertion order; the first key is the oldest insertion.
  const oldest = verifyCache.keys().next().value;
  if (oldest !== undefined) {
    verifyCache.delete(oldest);
  }
};

const buildIdentity = (claims: { userCode: string; userNo: string; locale: string }): Identity => ({
  userCode: claims.userCode,
  userNo: claims.userNo,
  locale: claims.locale,
  id: claims.userCode,
});

/**
 * DEV-ONLY escape hatch for the mock auth provider.
 *
 * When the local app is running with the mock provider, `MockAuthProvider`
 * persists the FIXED access token {@link MOCK_DEV_TOKEN} and sends it as
 * `Authorization: Bearer mock-dev-token` to every API route. Those routes
 * authenticate through `verifySsoAccessToken`, which normally calls Sungrow
 * `parseJwt` — and a mock token would never validate there. This short-circuit
 * recognises the fixed token and returns the deterministic mock identity
 * (`userNo: mock-tester-001`) WITHOUT contacting Sungrow, so `/api/sync` (pull)
 * and every other route can load data for the pre-seeded mock user.
 *
 * PRODUCTION SAFETY: gated behind the SAME double condition as the client
 * factory —
 *   1. `process.env.NODE_ENV !== 'production'`, AND
 *   2. `process.env.NEXT_PUBLIC_AUTH_PROVIDER === 'mock'`, AND
 *   3. the token equals {@link MOCK_DEV_TOKEN}.
 * Next.js statically inlines `NODE_ENV`, so this whole branch is provably-dead
 * code in any production build. Even if a prod env somehow set the mock flag,
 * the `NODE_ENV` guard still rejects it and the token falls through to the
 * normal Sungrow `parseJwt` verification (which rejects `mock-dev-token`).
 */
const tryMockIdentity = (token: string): Identity | null => {
  if (process.env.NODE_ENV === 'production') return null;
  if (process.env['NEXT_PUBLIC_AUTH_PROVIDER'] !== 'mock') return null;
  if (token !== MOCK_DEV_TOKEN) return null;
  return {
    userCode: MOCK_USER_CODE,
    userNo: MOCK_USER_NO,
    locale: MOCK_LOCALE,
    id: MOCK_USER_CODE,
  };
};

const runVerification = async (token: string): Promise<Identity | null> => {
  const envResult = validateSungrowEnv();
  if (!envResult.ok) {
    console.error('[access] Sungrow env misconfigured; cannot verify access token');
    return null;
  }
  const claims = await callParseJwt(envResult.env, token);
  if (!claims) return null;
  const identity = buildIdentity(claims);
  trimCacheIfNeeded();
  verifyCache.set(token, { identity, expireAt: Date.now() + CACHE_TTL_MS });
  return identity;
};

/**
 * Verify a Sungrow SSO access token and return the canonical {@link Identity}
 * (or `null` if the token is invalid / expired / parseJwt is unreachable).
 *
 * Cached for {@link CACHE_TTL_MS}; concurrent verifications of the same token
 * share one in-flight Promise.
 */
export const verifySsoAccessToken = async (token: string): Promise<Identity | null> => {
  if (!token) return null;

  // DEV-ONLY: accept the fixed mock token without contacting Sungrow. Always
  // false / inert in production (see `tryMockIdentity`).
  const mockIdentity = tryMockIdentity(token);
  if (mockIdentity) return mockIdentity;

  const cached = verifyCache.get(token);
  if (cached && cached.expireAt > Date.now()) {
    return cached.identity;
  }
  if (cached) {
    // expired entry — drop it so a failed re-verification doesn't keep stale data
    verifyCache.delete(token);
  }

  const existing = inFlight.get(token);
  if (existing) return existing;

  const promise = runVerification(token).finally(() => {
    inFlight.delete(token);
  });
  inFlight.set(token, promise);
  return promise;
};

/**
 * Test-only: reset the verify cache + in-flight maps. Not exported via index;
 * tests import it from `@/utils/access` directly.
 */
export const __resetVerifyCacheForTests = (): void => {
  verifyCache.clear();
  inFlight.clear();
};

/**
 * The legacy `{user, token}` shape API routes destructure. After PR3 every
 * route should be migrated to `buildUserContext` immediately, but we keep this
 * shim instead of a wider refactor because it isolates the "where do we read
 * the identity from?" change to one file.
 */
interface LegacyUserShim {
  id: string;
  userCode: string;
  userNo: string;
  locale: string;
}

export const validateUserAndToken = async (
  authHeader: string | null | undefined,
): Promise<{ user: LegacyUserShim; token: string } | Record<string, never>> => {
  if (!authHeader) return {};

  const token = authHeader.replace('Bearer ', '');
  if (!token) return {};

  const identity = await verifySsoAccessToken(token);
  if (!identity) return {};

  const user: LegacyUserShim = {
    id: identity.userNo,
    userCode: identity.userCode,
    userNo: identity.userNo,
    locale: identity.locale,
  };
  return { user, token };
};
