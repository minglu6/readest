import type { AuthProvider, AuthSession, Identity } from '@/types/auth';

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const SESSION_KEY_OAUTH = 'sungrow_oauth_state';

const isBrowser = (): boolean => typeof window !== 'undefined';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Type guards for the BFF (Next.js API route) response shape. The BFF returns
 * `{accessToken, refreshToken, expiresAt, identity}` on success; we validate
 * shape at runtime so callers never see partial data.
 */
const parseBffSession = (raw: unknown): AuthSession | null => {
  if (!isStringRecord(raw)) return null;
  const { accessToken, refreshToken, expiresAt, identity } = raw;
  if (!isString(accessToken) || !isString(refreshToken)) return null;
  if (!isNumber(expiresAt)) return null;
  if (!isStringRecord(identity)) return null;
  const { userCode, userNo, locale } = identity;
  if (!isString(userCode) || !isString(userNo) || !isString(locale)) return null;
  const id = isString(identity['id']) ? identity['id'] : userCode;
  const username = isString(identity['username']) ? identity['username'] : undefined;
  const parsedIdentity: Identity = {
    userCode,
    userNo,
    locale,
    id,
    username,
  };
  return {
    identity: parsedIdentity,
    tokens: { accessToken, refreshToken, expiresAt },
  };
};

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
    const userNo = isString(parsed['userNo']) ? parsed['userNo'] : '';
    const locale = isString(parsed['locale']) ? parsed['locale'] : 'zh_CN';
    const id = isString(parsed['id']) ? parsed['id'] : userCode;
    const username = isString(parsed['username']) ? parsed['username'] : undefined;
    const identity: Identity = { userCode, userNo, locale, id, username };
    return {
      identity,
      tokens: { accessToken, refreshToken, expiresAt: 0 },
    };
  } catch {
    return null;
  }
};

const base64UrlEncode = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
};

/**
 * Generate a cryptographically-random `state` parameter for the OAuth flow.
 * Falls back to `crypto.randomUUID` if `getRandomValues` is unavailable.
 */
const generateState = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return base64UrlEncode(bytes);
  }
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  throw new Error('No secure random source available');
};

// NOTE: Next.js only inlines `process.env.NEXT_PUBLIC_*` into the browser
// bundle when the key is a STRING LITERAL (`process.env.FOO` or
// `process.env['FOO']`). `process.env[key]` with a variable key cannot be
// statically analyzed and stays `undefined` at runtime in the browser. All
// browser-side reads of NEXT_PUBLIC_* below MUST use literal keys.

const resolveRedirectUri = (): string => {
  const fromEnv = process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'];
  if (fromEnv && isString(fromEnv)) return fromEnv;
  if (isBrowser()) return `${window.location.origin}/auth/callback`;
  throw new Error('NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI not set and no window.location available');
};

interface PersistedOAuthState {
  state: string;
  returnTo: string;
}

const writeOAuthState = (state: string, returnTo: string): void => {
  if (!isBrowser()) return;
  window.sessionStorage.setItem(SESSION_KEY_OAUTH, JSON.stringify({ state, returnTo }));
};

const readOAuthState = (): PersistedOAuthState | null => {
  if (!isBrowser()) return null;
  const raw = window.sessionStorage.getItem(SESSION_KEY_OAUTH);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isStringRecord(parsed)) return null;
    const { state, returnTo } = parsed;
    if (!isString(state) || !isString(returnTo)) return null;
    return { state, returnTo };
  } catch {
    return null;
  }
};

const clearOAuthState = (): void => {
  if (!isBrowser()) return;
  window.sessionStorage.removeItem(SESSION_KEY_OAUTH);
};

/**
 * Build the iSungrow authorize URL for a pre-generated `state`. Throws when
 * required NEXT_PUBLIC_* env vars are missing (same contract as beginLogin).
 */
const buildAuthorizeUrl = (state: string): string => {
  const baseUrl = process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];
  const clientId = process.env['NEXT_PUBLIC_SUNGROW_SSO_CLIENT_ID'];
  if (!baseUrl) throw new Error('Missing required env: NEXT_PUBLIC_SUNGROW_SSO_BASE_URL');
  if (!clientId) throw new Error('Missing required env: NEXT_PUBLIC_SUNGROW_SSO_CLIENT_ID');
  const redirectUri = resolveRedirectUri();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
  });
  return `${baseUrl.replace(/\/+$/, '')}/uaa/oauth/authorize?${params.toString()}`;
};

/**
 * iSungrow SSO provider (OAuth2 authorization-code flow).
 *
 * The browser-facing side of this provider only knows how to:
 *  1. Kick the user over to the SSO portal (`beginLogin`)
 *  2. Hand the returned `code` to our BFF for exchange (`handleSungrowCallback`)
 *  3. Refresh / logout via the BFF (`refresh`, `logout`)
 *
 * `client_secret` lives strictly in the BFF (`/api/auth/sungrow/*`) so it
 * never leaks to the bundle. See SSO doc §2 for the protocol details.
 */
export class SungrowSSOProvider implements AuthProvider {
  readonly id = 'sungrow' as const;

  /**
   * Per-tab in-flight refresh lock. The iSungrow refresh_token grant is
   * single-use (SSO doc §2.5 — the response carries a NEW refresh_token,
   * and the old one is consumed). If two callsites (e.g. two concurrent
   * 401-retry handlers) race the refresh, the second hit will be rejected
   * by the IdP and force the user to log in again. This Promise dedups
   * concurrent calls inside one tab so a single network exchange serves all.
   *
   * NOTE: this is per-tab only. Cross-tab dedup would need BroadcastChannel
   * or a leader-election scheme; the storage-event listener in AuthContext
   * propagates the resulting session but does not coordinate the refresh
   * itself. Documented limitation — revisit when multi-tab refresh storms
   * appear in production telemetry.
   */
  private refreshInFlight: Promise<AuthSession | null> | null = null;

  async restoreSession(): Promise<AuthSession | null> {
    return readPersisted();
  }

  async beginLogin(returnTo: string): Promise<void> {
    if (!isBrowser()) return;
    const state = generateState();
    writeOAuthState(state, returnTo);
    window.location.assign(buildAuthorizeUrl(state));
  }

  async persistSession(session: AuthSession): Promise<AuthSession> {
    writeStorage(session);
    return session;
  }

  async refresh(): Promise<AuthSession | null> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      if (!isBrowser()) return null;
      const refreshToken = window.localStorage.getItem(STORAGE_KEY_REFRESH);
      if (!refreshToken) return null;
      try {
        const response = await fetch('/api/auth/sungrow/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken }),
        });
        if (response.status === 401) {
          clearStorage();
          return null;
        }
        if (!response.ok) return null;
        const raw = (await response.json()) as unknown;
        const session = parseBffSession(raw);
        if (!session) return null;
        writeStorage(session);
        return session;
      } catch {
        return null;
      }
    })();
    try {
      return await this.refreshInFlight;
    } finally {
      this.refreshInFlight = null;
    }
  }

  /**
   * Logout — clear local credentials, then navigate to iSungrow `/uaa/logout`
   * with `Referer` set to a fresh authorize URL. After the IdP drops its
   * session it forwards to authorize, which shows the SSO login form —
   * skipping the SunReader intermediate `/auth` button page.
   *
   * Returns `true` when `window.location.assign` was started (caller must not
   * navigate elsewhere). Returns `false` when only local cleanup ran.
   *
   * `active=false` (token-refresh invalidation): clear storage only, no IdP
   * redirect — SSO doc §2.6.
   */
  async logout(opts: { active: boolean }): Promise<boolean> {
    clearStorage();
    if (!opts.active) return false;
    if (!isBrowser()) return false;
    try {
      const baseUrl = process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];
      if (!baseUrl) return false;
      // Seed OAuth state now so the post-logout authorize hop can complete
      // the callback without bouncing through /auth first.
      const state = generateState();
      writeOAuthState(state, '/');
      const authorizeUrl = buildAuthorizeUrl(state);
      const params = new URLSearchParams({ Referer: authorizeUrl });
      const url = `${baseUrl.replace(/\/+$/, '')}/uaa/logout?${params.toString()}`;
      window.location.assign(url);
      return true;
    } catch (err) {
      console.warn('[sungrow] logout redirect failed', err);
      return false;
    }
  }
}

/**
 * Handle the `/auth/callback?code=...&state=...` redirect from iSungrow SSO.
 *
 *  1. Validate the `state` matches the one we wrote to sessionStorage before
 *     redirecting (CSRF protection per RFC 6749 §10.12).
 *  2. POST the `code` to our BFF, which exchanges it for tokens server-side
 *     (the `client_secret` never touches the browser).
 *  3. Persist the resulting session and return the `returnTo` URL so the
 *     caller can navigate the user back where they came from.
 *
 * Throws on CSRF mismatch, BFF errors, or malformed responses — the caller
 * (`auth/callback/page.tsx`) should redirect to `/auth/error` on any throw.
 */
export const handleSungrowCallback = async (
  searchParams: URLSearchParams,
): Promise<{ session: AuthSession; returnTo: string }> => {
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  if (!code) {
    throw new Error('Missing OAuth code in callback URL');
  }
  const persisted = readOAuthState();
  if (!persisted) {
    throw new Error('Invalid OAuth state — possible CSRF attempt');
  }
  if (!state || state !== persisted.state) {
    throw new Error('Invalid OAuth state — possible CSRF attempt');
  }
  // Always clear the persisted state on first read, so a replay cannot reuse it.
  clearOAuthState();

  const response = await fetch('/api/auth/sungrow/exchange', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as unknown;
      if (isStringRecord(body) && isString(body['error'])) {
        detail = body['error'];
      }
    } catch {
      // ignore parse failure — fall back to status code message
    }
    throw new Error(`Sungrow exchange failed: ${detail}`);
  }
  const raw = (await response.json()) as unknown;
  const session = parseBffSession(raw);
  if (!session) {
    throw new Error('Sungrow exchange returned malformed session');
  }
  writeStorage(session);
  return { session, returnTo: persisted.returnTo || '/' };
};

export type { TokenBundle } from '@/types/auth';
