import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Identity } from '@/types/auth';

/**
 * Supabase admin client factory + per-user-context helper (PR1 of the
 * `05-14-sso-identity-supabase-auth-sync-ai-stripe` task).
 *
 *  ⚠️ DANGER: this module uses `SUPABASE_SERVICE_ROLE_KEY`, which has full
 *  superuser access to the database (bypasses every RLS policy).
 *
 *  - This file MUST stay server-only. Do NOT import it from any client
 *    component, hook, or anything that ends up in the browser bundle.
 *  - Never log the resolved client / key, never echo it back in an API
 *    response.
 *  - PR2's sync/storage routes will replace `createSupabaseClient(token)`
 *    with `getSupabaseAdmin()` + explicit `.eq('user_id', ctx.userNo)`
 *    filtering via {@link scopeToUser} below.
 */

let cached: SupabaseClient | null = null;

export const getSupabaseAdmin = (): SupabaseClient => {
  if (cached) return cached;
  // Prefer the runtime server URL (`SUPABASE_URL`, e.g. http://kong:8000 in
  // Docker) over the build-time-inlined `NEXT_PUBLIC_SUPABASE_URL` (often a
  // LAN host that containers cannot reach on Docker Desktop / WSL2).
  const url = process.env['SUPABASE_URL'] || process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url) {
    throw new Error('Missing required env: SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL');
  }
  if (!key) {
    throw new Error('Missing required env: SUPABASE_SERVICE_ROLE_KEY');
  }
  cached = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cached;
};

/**
 * Test-only: reset the cached admin client so tests that stub env vars get a
 * fresh factory call. Not for production use.
 */
export const __resetSupabaseAdminForTests = (): void => {
  cached = null;
};

/**
 * `UserContext` is the canonical "authenticated user" shape passed to data
 * helpers in PR2's sync/storage routes. Using a typed object (rather than
 * a bare `userNo: string`) forces callers to thread the identity through
 * explicitly — it's easy to grep for, easy to audit, and harder to confuse
 * with other string parameters.
 */
export interface UserContext {
  readonly userNo: string;
  readonly userCode: string;
  readonly locale: string;
}

export const buildUserContext = (identity: Identity): UserContext => ({
  userNo: identity.userNo,
  userCode: identity.userCode,
  locale: identity.locale,
});

/**
 * Standardise the per-user filter so every query goes through the same
 * `(column, value)` pair. PR2's routes will call:
 *
 * ```ts
 * const supabase = getSupabaseAdmin();
 * const { data } = await scopeToUser(supabase.from('replicas').select('*'), ctx);
 * ```
 *
 * The CI grep check (`grep -nE "\.from\('replicas'\)" src | …`) is the real
 * enforcement layer — this helper just gives callers a single right way to
 * spell the filter so the grep stays cheap.
 */
type Filterable<T> = { eq(column: string, value: string): T };

export const scopeToUser = <T extends Filterable<T>>(query: T, ctx: UserContext): T =>
  query.eq('user_id', ctx.userNo);
