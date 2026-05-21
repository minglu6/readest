import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase admin client factory for the readest-admin app (P2 sync worker).
 *
 *  ⚠️ DANGER: this module uses `SUPABASE_SERVICE_ROLE_KEY`, which has full
 *  superuser access to the Supabase database (bypasses every RLS policy).
 *
 *  - This file MUST stay server-only. Do NOT import it from any client
 *    component, hook, or anything that ends up in the browser bundle.
 *  - Never log the resolved client / key, never echo it back in an API
 *    response.
 *  - Mirrors `apps/readest-app/src/utils/supabaseAdmin.ts`. Whenever the
 *    upstream contract changes (URL var name, options), the two factories
 *    should stay in lockstep — the BFF still owns the canonical client;
 *    the admin app only joins it for cross-tenant fan-out work.
 *
 *  Env vars (both required):
 *   - SUPABASE_URL                — the project's REST URL
 *   - SUPABASE_SERVICE_ROLE_KEY   — service-role JWT (NOT the anon key)
 */

let cached: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url) {
    throw new Error('Missing required env: SUPABASE_URL');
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
}

/**
 * Test-only: reset the cached admin client so tests that stub env vars get a
 * fresh factory call. Not for production use.
 */
export function __resetSupabaseAdminForTests(): void {
  cached = null;
}
