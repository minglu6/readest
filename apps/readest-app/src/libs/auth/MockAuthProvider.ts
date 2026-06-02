import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import {
  MOCK_DEV_TOKEN,
  MOCK_LOCALE,
  MOCK_USER_CODE,
  MOCK_USER_NO,
} from '@/libs/auth/mockIdentity';
import type { AuthProvider, AuthSession, Identity } from '@/types/auth';

/**
 * ⚠️ DEV-ONLY mock auth provider — a local escape hatch so we can drive the
 * user-facing app (library page, watermark, sync, Supabase reads) WITHOUT a
 * live iSungrow SSO portal.
 *
 * This file is only ever instantiated by `getAuthProvider` (`@/libs/auth`) when
 * BOTH conditions hold:
 *
 *   - `process.env.NODE_ENV !== 'production'`, AND
 *   - `process.env.NEXT_PUBLIC_AUTH_PROVIDER === 'mock'`.
 *
 * In any production build the factory returns the Sungrow provider regardless
 * of env values (Next inlines NODE_ENV, so the mock branch is dead code).
 *
 * How login works:
 *   `beginLogin` signs into the LOCAL self-hosted Supabase (gotrue at
 *   `NEXT_PUBLIC_SUPABASE_URL`, normally `http://localhost:8000`) with a fixed
 *   test account via `signInWithPassword` (creating it via `signUp` first if it
 *   does not exist — local gotrue allows anon sign-up by default). This keeps
 *   the supabase-js client able to mint a session if any client-side Supabase
 *   read needs one. The sign-in is best-effort: if local gotrue is down the
 *   mock session is still established so the UI can boot.
 *
 * DATA OWNERSHIP — IMPORTANT:
 *   The persisted access token (localStorage `token`) is the FIXED value
 *   {@link MOCK_DEV_TOKEN}, NOT the Supabase access token. The server dev
 *   short-circuit in `verifySsoAccessToken` (`@/utils/access`) recognises this
 *   exact token and returns the fixed identity below WITHOUT calling Sungrow
 *   `parseJwt`. The identity's `userNo` is the deterministic constant
 *   {@link MOCK_USER_NO} (`mock-tester-001`), so all synced rows + the
 *   `user_registry` entry are keyed on a value the operator can pre-seed.
 *
 * The session is persisted into the SAME localStorage keys the Sungrow provider
 * uses (`token` / `refresh_token` / `user`), so `AuthContext`, the watermark,
 * and `getAccessToken` / `getUserID` (`@/utils/access`) all read it
 * transparently.
 *
 * Test account (see also the task PRD):
 *   email:    dev-mock@local.test
 *   password: dev-mock-password-001
 *   userNo (data-ownership key): mock-tester-001  (== MOCK_USER_NO)
 */

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

/** Fixed dev test account for the local Supabase sign-in. */
export const MOCK_EMAIL = 'dev-mock@local.test';
export const MOCK_PASSWORD = 'dev-mock-password-001';

const isBrowser = (): boolean => typeof window !== 'undefined';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const resolveSupabaseUrl = (): string | null =>
  process.env['NEXT_PUBLIC_SUPABASE_URL'] ?? process.env['SUPABASE_URL'] ?? null;

const resolveSupabaseAnonKey = (): string | null =>
  process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ?? process.env['SUPABASE_ANON_KEY'] ?? null;

/**
 * The fixed mock identity. `userNo` is the deterministic data-ownership key
 * (see module doc); `id` mirrors `userCode` for PostHog/UI parity with the
 * Sungrow identity shim.
 */
const MOCK_IDENTITY: Identity = {
  userCode: MOCK_USER_CODE,
  userNo: MOCK_USER_NO,
  locale: MOCK_LOCALE,
  id: MOCK_USER_CODE,
};

const buildMockSession = (refreshToken: string): AuthSession => ({
  identity: { ...MOCK_IDENTITY },
  // The access token is the FIXED mock token (recognised by the server
  // short-circuit), NOT the Supabase access token.
  tokens: { accessToken: MOCK_DEV_TOKEN, refreshToken, expiresAt: 0 },
});

const writeStorage = (session: AuthSession): void => {
  if (!isBrowser()) return;
  window.localStorage.setItem(STORAGE_KEY_TOKEN, session.tokens.accessToken);
  window.localStorage.setItem(STORAGE_KEY_REFRESH, session.tokens.refreshToken);
  window.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(session.identity));
};

const clearStorage = (): void => {
  if (!isBrowser()) return;
  window.localStorage.removeItem(STORAGE_KEY_TOKEN);
  window.localStorage.removeItem(STORAGE_KEY_REFRESH);
  window.localStorage.removeItem(STORAGE_KEY_USER);
};

const readPersisted = (): AuthSession | null => {
  if (!isBrowser()) return null;
  const accessToken = window.localStorage.getItem(STORAGE_KEY_TOKEN);
  const refreshToken = window.localStorage.getItem(STORAGE_KEY_REFRESH);
  const rawUser = window.localStorage.getItem(STORAGE_KEY_USER);
  if (!accessToken || !refreshToken || !rawUser) return null;
  try {
    const parsed = JSON.parse(rawUser) as unknown;
    if (!isStringRecord(parsed)) return null;
    const userCode = parsed['userCode'];
    if (!isString(userCode)) return null;
    const userNo = isString(parsed['userNo']) ? parsed['userNo'] : MOCK_USER_NO;
    const locale = isString(parsed['locale']) ? parsed['locale'] : MOCK_LOCALE;
    const id = isString(parsed['id']) ? parsed['id'] : userCode;
    const identity: Identity = { userCode, userNo, locale, id };
    return {
      identity,
      tokens: { accessToken, refreshToken, expiresAt: 0 },
    };
  } catch {
    return null;
  }
};

/**
 * Local-Supabase mock provider. Implements the full {@link AuthProvider}
 * contract so AuthContext can drive it identically to the Sungrow provider.
 */
export class MockAuthProvider implements AuthProvider {
  readonly id = 'mock' as const;

  private client: SupabaseClient | null = null;

  private getClient(): SupabaseClient | null {
    if (this.client) return this.client;
    const url = resolveSupabaseUrl();
    const key = resolveSupabaseAnonKey();
    if (!url || !key) {
      console.warn(
        '[mock-auth] Supabase URL/anon key not set; skipping local Supabase sign-in. ' +
          'The mock UI session still works, but client-side Supabase reads will be unauthenticated.',
      );
      return null;
    }
    this.client = createClient(url, key, {
      auth: {
        // We persist the session ourselves into the shared localStorage keys
        // (token / refresh_token / user) to match the Sungrow provider; do not
        // let supabase-js write its own competing session under a different key.
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    return this.client;
  }

  async restoreSession(): Promise<AuthSession | null> {
    return readPersisted();
  }

  /**
   * For the Sungrow provider this redirects to the IdP and never resolves on
   * success. The mock provider has no IdP: it establishes a local Supabase
   * session (best-effort), persists the mock session (with the FIXED mock
   * token + deterministic identity), then navigates to `returnTo` so the app
   * boots into the authenticated state.
   */
  async beginLogin(returnTo: string): Promise<void> {
    const refreshToken = await this.signInOrSignUp();
    writeStorage(buildMockSession(refreshToken));
    if (isBrowser()) {
      window.location.assign(returnTo || '/');
    }
  }

  async persistSession(session: AuthSession): Promise<AuthSession> {
    writeStorage(session);
    return session;
  }

  /**
   * Re-establish the local Supabase session if possible, but ALWAYS return the
   * fixed mock session shape (the access token stays {@link MOCK_DEV_TOKEN}).
   * Returns `null` only when there is no persisted session at all.
   */
  async refresh(): Promise<AuthSession | null> {
    if (!isBrowser()) return null;
    const existingRefresh = window.localStorage.getItem(STORAGE_KEY_REFRESH);
    if (!existingRefresh) return null;

    let refreshToken = existingRefresh;
    const client = this.getClient();
    if (client) {
      try {
        const { data, error } = await client.auth.refreshSession({
          refresh_token: existingRefresh,
        });
        if (!error && data.session) {
          refreshToken = data.session.refresh_token;
        }
      } catch {
        // keep the existing refresh token — mock session does not depend on it
      }
    }
    const session = buildMockSession(refreshToken);
    writeStorage(session);
    return session;
  }

  /**
   * Tear down the local session. There is no remote IdP to call, so `active`
   * only matters for symmetry with the Sungrow contract — we always just clear
   * the local credentials and (best-effort) sign the Supabase client out.
   */
  async logout(_opts: { active: boolean }): Promise<void> {
    clearStorage();
    try {
      await this.getClient()?.auth.signOut();
    } catch {
      // best-effort — local logout state is already complete
    }
  }

  /**
   * Sign in with the fixed test account; if the account does not exist yet,
   * create it via `signUp` and retry. Returns the Supabase refresh token when
   * available (stored only for parity — the mock session does not depend on
   * it), or the mock token as a placeholder when local Supabase is unreachable.
   *
   * Failures are swallowed: the mock UI session must boot even if local gotrue
   * is down, since the data-layer auth no longer depends on the Supabase token.
   */
  private async signInOrSignUp(): Promise<string> {
    const client = this.getClient();
    if (!client) return MOCK_DEV_TOKEN;

    try {
      const signIn = await client.auth.signInWithPassword({
        email: MOCK_EMAIL,
        password: MOCK_PASSWORD,
      });
      if (!signIn.error && signIn.data.session) {
        return signIn.data.session.refresh_token;
      }

      const signUp = await client.auth.signUp({
        email: MOCK_EMAIL,
        password: MOCK_PASSWORD,
      });
      if (!signUp.error && signUp.data.session) {
        return signUp.data.session.refresh_token;
      }

      // No session from signUp (confirmation flow): retry sign-in.
      const retry = await client.auth.signInWithPassword({
        email: MOCK_EMAIL,
        password: MOCK_PASSWORD,
      });
      if (!retry.error && retry.data.session) {
        return retry.data.session.refresh_token;
      }
      console.warn('[mock-auth] local Supabase sign-in did not yield a session; continuing anyway');
    } catch (err) {
      console.warn('[mock-auth] local Supabase sign-in failed; continuing anyway', err);
    }
    return MOCK_DEV_TOKEN;
  }
}
