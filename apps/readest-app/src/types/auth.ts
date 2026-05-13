/**
 * Authentication identity and provider abstractions.
 *
 * `Identity` is the canonical user object exposed by `useAuth().user`.
 *  - Core fields (`userCode`, `userNo`, `locale`) align with the iSungrow
 *    SSO `parseJwt` response (see docs/阳光电源统一身份与访问管理平台接入规范.docx §2.4).
 *  - Optional shim fields (`id`, `email`, `user_metadata`) keep the existing
 *    readest business code (~111 useAuth call sites) compiling during the
 *    Supabase → SSO migration. They will be removed in a later cleanup PR
 *    once those call sites have migrated to Identity-native fields.
 */
export interface Identity {
  userCode: string;
  userNo: string;
  locale: string;
  departments?: string[];
  clearance?: number;
  id: string;
  email?: string;
  user_metadata?: {
    full_name?: string;
    picture?: string;
    avatar_url?: string;
    [key: string]: unknown;
  };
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

export type AuthProviderId = 'mock' | 'supabase' | 'sungrow';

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
   */
  logout(opts: { active: boolean }): Promise<void>;
}
