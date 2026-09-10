import type { AuthSession, Identity } from '@/types/sso';

/**
 * iSungrow SSO provider for `apps/readest-admin`.
 *
 * Ported from `apps/readest-app/src/libs/auth/SungrowSSOProvider.ts`. Two
 * differences from the C-side:
 *
 *  1. Admin app does not have the `AuthProvider` interface abstraction
 *     (single-provider — Sungrow only) so this is a free-standing class with
 *     the same public API. The admin pages reach for it directly.
 *  2. After a successful exchange / refresh, the admin app also mirrors the
 *     tokens into a cookie pair (`sso-access-token` non-httpOnly + path=/,
 *     `sso-refresh-token` httpOnly + path=/) so that Server Components can
 *     read the access token via `next/headers`. The localStorage write stays
 *     so client-side fetches in admin keep the same shape as the C-side.
 *
 * NOTE: cookie writes happen from the **callback page** (which has access to
 * `document.cookie`), NOT from inside the provider class. That keeps the
 * provider pure-data and the cookie boundary visible in the route.
 */

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const SESSION_KEY_OAUTH = 'sungrow_oauth_state';

/**
 * Cookie names mirrored on the admin app. The access token is readable from
 * client JS (non-httpOnly) so client fetches can reuse the same value; the
 * refresh token is httpOnly to keep the long-lived secret off-bundle.
 */
export const COOKIE_ACCESS_TOKEN = 'sso-access-token';
export const COOKIE_REFRESH_TOKEN = 'sso-refresh-token';
export const COOKIE_USER = 'sso-user';

const isBrowser = (): boolean => typeof window !== 'undefined';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Type guard for the BFF (Next.js API route) response shape.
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
  const parsedIdentity: Identity = { userCode, userNo, locale, id, username };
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

// NEXT_PUBLIC_* env reads MUST use literal-key bracket form so Next.js can
// statically inline them into the browser bundle (frontend spec rule).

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
 */
export class SungrowSSOProvider {
  readonly id = 'sungrow' as const;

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
        if (response.status === 401 || response.status === 403) {
          clearStorage();
          clearSessionCookies();
          return null;
        }
        if (!response.ok) return null;
        const raw = (await response.json()) as unknown;
        const session = parseBffSession(raw);
        if (!session) return null;
        writeStorage(session);
        writeSessionCookies(session);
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
   * Logout — clear local credentials + BFF cookies, then navigate to
   * iSungrow `/uaa/logout` with `Referer` set to a fresh authorize URL so
   * the user lands on the SSO login form (AuthPage auto-starts SSO; without
   * an IdP logout the surviving cookie would silently re-authenticate).
   *
   * Returns `true` when a browser navigation was started.
   */
  async logout(opts: { active: boolean }): Promise<boolean> {
    clearStorage();
    clearSessionCookies();
    try {
      await fetch('/api/auth/sungrow/logout', { method: 'POST' });
    } catch (err) {
      console.error('[sungrow] server logout failed', err);
    }
    if (!opts.active) return false;
    if (!isBrowser()) return false;
    try {
      const baseUrl = process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];
      if (!baseUrl) return false;
      const state = generateState();
      writeOAuthState(state, '/books');
      const authorizeUrl = buildAuthorizeUrl(state);
      const params = new URLSearchParams({ Referer: authorizeUrl });
      const url = `${baseUrl.replace(/\/+$/, '')}/uaa/logout?${params.toString()}`;
      window.location.assign(url);
      return true;
    } catch (err) {
      console.error('[sungrow] logout redirect failed', err);
      return false;
    }
  }
}

/**
 * Write the access-token + user-code cookies on the browser. The refresh
 * token cookie is set by the BFF (`/api/auth/sungrow/exchange`) with
 * `Set-Cookie: HttpOnly` so it cannot be written from JS. We DO mirror the
 * `sso-access-token` cookie here (path=/, SameSite=Lax) so Server Components
 * can read it via `next/headers`.
 *
 * Cookie TTL: align with the access-token expiry when known; otherwise default
 * to 1h (the iSungrow token TTL we've observed is ~2h, but we'd rather expire
 * a hair early than late).
 */
function writeSessionCookies(session: AuthSession): void {
  if (typeof document === 'undefined') return;
  const accessTtlSec = session.tokens.expiresAt
    ? Math.max(1, Math.floor((session.tokens.expiresAt - Date.now()) / 1000))
    : 3600;
  const accessCookie = [
    `${COOKIE_ACCESS_TOKEN}=${encodeURIComponent(session.tokens.accessToken)}`,
    `Max-Age=${accessTtlSec}`,
    'Path=/',
    'SameSite=Lax',
  ].join('; ');
  document.cookie = accessCookie;

  // Mirror the user code in a non-httpOnly cookie so Server Components can
  // identify the user without parsing the JWT. The access token cookie also
  // carries the userCode in its claims, but exposing it as a sibling cookie
  // keeps the header parsing simple.
  const userCookie = [
    `${COOKIE_USER}=${encodeURIComponent(JSON.stringify(session.identity))}`,
    `Max-Age=${accessTtlSec}`,
    'Path=/',
    'SameSite=Lax',
  ].join('; ');
  document.cookie = userCookie;
}

function clearSessionCookies(): void {
  if (typeof document === 'undefined') return;
  for (const name of [COOKIE_ACCESS_TOKEN, COOKIE_USER]) {
    document.cookie = `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
  }
  // Refresh-token cookie is httpOnly — only the BFF logout endpoint can clear it.
}

/**
 * Handle the `/auth/callback?code=...&state=...` redirect from iSungrow SSO.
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
      // ignore parse failure
    }
    throw new Error(`Sungrow exchange failed: ${detail}`);
  }
  const raw = (await response.json()) as unknown;
  const session = parseBffSession(raw);
  if (!session) {
    throw new Error('Sungrow exchange returned malformed session');
  }
  writeStorage(session);
  writeSessionCookies(session);
  return { session, returnTo: persisted.returnTo || '/books' };
};

export type { TokenBundle } from '@/types/sso';
