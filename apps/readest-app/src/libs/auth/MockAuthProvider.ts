import {
  MOCK_DEV_TOKEN,
  MOCK_LOCALE,
  MOCK_USER_CODE,
  MOCK_USER_NO,
} from '@/libs/auth/mockIdentity';
import type { AuthProvider, AuthSession, Identity } from '@/types/auth';

/**
 * ⚠️ DEV-ONLY mock auth provider — a local escape hatch so we can drive the
 * user-facing app (library page, watermark, sync) WITHOUT a live iSungrow SSO
 * portal.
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
 * NO SUPABASE / NO GoTrue:
 *   The mock provider does NOT call Supabase at all — not `signInWithPassword`,
 *   not `signUp`, not the shared `supabase` singleton. The server-side auth for
 *   `/api/sync` (and friends) goes through `tryMockIdentity` in `@/utils/access`,
 *   which short-circuits on the FIXED token {@link MOCK_DEV_TOKEN} and never
 *   parses a real Supabase JWT. So a real Supabase session is unnecessary.
 *
 *   This is deliberate: importing/using a second GoTrue client (or even the
 *   shared singleton's `auth.*` methods) contends the navigator LockManager lock
 *   keyed on the auth storage key, which deadlocked `signInWithPassword` for an
 *   existing account and left `beginLogin` hanging on /auth. By removing all
 *   Supabase usage, login is synchronous, deterministic, instant, and always
 *   navigates — and the "Multiple GoTrueClient instances detected" warning is
 *   gone because this provider never constructs or touches a GoTrue client.
 *
 * How login works:
 *   `beginLogin` writes the mock session to localStorage (`token` /
 *   `refresh_token` / `user`) and immediately navigates to `returnTo`. No await.
 *
 * DATA OWNERSHIP — IMPORTANT:
 *   The persisted access token (localStorage `token`) is the FIXED value
 *   {@link MOCK_DEV_TOKEN}. The identity's `userNo` is the deterministic
 *   constant {@link MOCK_USER_NO} (`mock-tester-001`), so all synced rows + the
 *   `user_registry` entry are keyed on a value the operator can pre-seed.
 *
 * The session is persisted into the SAME localStorage keys the Sungrow provider
 * uses (`token` / `refresh_token` / `user`), so `AuthContext`, the watermark,
 * and `getAccessToken` / `getUserID` (`@/utils/access`) all read it
 * transparently.
 *
 *   userNo (data-ownership key): mock-tester-001  (== MOCK_USER_NO)
 */

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const isBrowser = (): boolean => typeof window !== 'undefined';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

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

const buildMockSession = (): AuthSession => ({
  identity: { ...MOCK_IDENTITY },
  // Both tokens are the FIXED mock token (recognised by the server
  // short-circuit). There is no real Supabase session behind this.
  tokens: { accessToken: MOCK_DEV_TOKEN, refreshToken: MOCK_DEV_TOKEN, expiresAt: 0 },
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
 * Pure-localStorage mock provider. Implements the full {@link AuthProvider}
 * contract so AuthContext can drive it identically to the Sungrow provider —
 * but it never touches Supabase / GoTrue (see module doc).
 */
export class MockAuthProvider implements AuthProvider {
  readonly id = 'mock' as const;

  async restoreSession(): Promise<AuthSession | null> {
    return readPersisted();
  }

  /**
   * For the Sungrow provider this redirects to the IdP and never resolves on
   * success. The mock provider has no IdP and no Supabase round-trip: it writes
   * the fixed mock session to localStorage and navigates to `returnTo`. This is
   * synchronous and deterministic — a single click always logs in and redirects,
   * with no `await` that could hang.
   */
  async beginLogin(returnTo: string): Promise<void> {
    writeStorage(buildMockSession());
    if (isBrowser()) {
      window.location.assign(returnTo || '/');
    }
  }

  async persistSession(session: AuthSession): Promise<AuthSession> {
    writeStorage(session);
    return session;
  }

  /**
   * "Refresh" the mock session. There is no real token to renew — we simply
   * re-write the fixed mock session and return it. Returns `null` only when no
   * session is currently persisted (mirrors the Sungrow "logged out" contract).
   */
  async refresh(): Promise<AuthSession | null> {
    const existing = readPersisted();
    if (!existing) return null;
    const session = buildMockSession();
    writeStorage(session);
    return session;
  }

  /**
   * Tear down the local session. There is no remote IdP or Supabase session to
   * sign out of — clearing localStorage is the whole logout. `active` is kept
   * only for API symmetry with the Sungrow contract.
   */
  async logout(_opts: { active: boolean }): Promise<boolean> {
    clearStorage();
    return false;
  }
}
