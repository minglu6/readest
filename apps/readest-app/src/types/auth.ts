/**
 * Authentication identity and provider abstractions.
 *
 * `Identity` is the canonical user object exposed by `useAuth().user`.
 *  - Core fields (`userCode`, `userNo`, `locale`) align with the iSungrow
 *    SSO `parseJwt` response (see docs/阳光电源统一身份与访问管理平台接入规范.docx §2.4).
 *  - `id` is preserved as a stable userKey for telemetry (`posthog.identify`)
 *    and any UI bits keyed by user; it always equals `userCode`.
 *  - `departments` / `clearance` are reserved for future master-data
 *    integration; PR4 leaves them undefined (see PRD Out of Scope).
 */
export interface Identity {
  userCode: string;
  userNo: string;
  locale: string;
  departments?: string[];
  clearance?: number;
  id: string;
  /** Chinese display name from iSungrow SSO (`username`, e.g. "卢明"). */
  username?: string;
}

export interface TokenBundle {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface AuthSession {
  identity: Identity;
  tokens: TokenBundle;
}

/**
 * `mock` is a DEV-ONLY provider id. It only ever surfaces when
 * `NODE_ENV !== 'production'` AND `NEXT_PUBLIC_AUTH_PROVIDER === 'mock'`
 * (see `getAuthProvider` in `@/libs/auth`). Production builds collapse to
 * `sungrow` regardless of any env value, so this union member can never be
 * the active provider in a prod bundle.
 */
export type AuthProviderId = 'sungrow' | 'mock';

export interface AuthProvider {
  readonly id: AuthProviderId;

  /**
   * Restore a previously persisted session, if any. Called once on app boot.
   * Implementations should return `null` when no session exists or the
   * persisted session is no longer valid.
   */
  restoreSession(): Promise<AuthSession | null>;

  /**
   * Kick off a login flow. For redirect-based providers this typically calls
   * `window.location.assign(...)` and never resolves on success.
   */
  beginLogin(returnTo: string): Promise<void> | void;

  /**
   * Persist a freshly-acquired session (used by callback / inline login flows).
   * Returns the persisted session for callers that need the canonical shape.
   */
  persistSession(session: AuthSession): Promise<AuthSession>;

  /**
   * Refresh the current session. Returns `null` when the refresh fails and the
   * caller should treat the user as logged out.
   */
  refresh(): Promise<AuthSession | null>;

  /**
   * Tear down the session.
   *  - `active=true` means the user clicked logout — providers may redirect to
   *    the IdP's logout endpoint.
   *  - `active=false` means the session expired or was invalidated remotely —
   *    providers must NOT call the IdP logout endpoint (per SSO doc §2.6).
   *
   * Returns `true` when a browser navigation to the IdP logout URL was started
   * (caller must not navigate elsewhere). Returns `false` when only local
   * cleanup ran and the caller should send the user to `/auth`.
   */
  logout(opts: { active: boolean }): Promise<boolean>;
}
