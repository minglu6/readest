import type { AuthProvider, AuthSession, Identity, TokenBundle } from '@/types/auth';

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const MOCK_TOKEN_TTL_MS = 60 * 60 * 1000;

const isBrowser = (): boolean => typeof window !== 'undefined';

const readIdentity = (): Identity | null => {
  if (!isBrowser()) return null;
  const raw = window.localStorage.getItem(STORAGE_KEY_USER);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Identity;
    if (parsed && typeof parsed.userCode === 'string') return parsed;
    return null;
  } catch {
    return null;
  }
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

/**
 * Local-only auth provider for development without SSO credentials.
 * Reads/writes identity and synthetic tokens to localStorage; never hits
 * the network. Sungrow Provider replaces it in real environments.
 */
export class MockAuthProvider implements AuthProvider {
  readonly id = 'mock' as const;

  /**
   * Per-tab in-flight refresh lock. OAuth2 refresh_token grants are
   * single-use (a refresh swaps the token), so two concurrent refresh()
   * calls would race and consume each other's grant. This Promise dedups
   * them so the second caller awaits the first one's result.
   *
   * NOTE: this is per-tab only. Cross-tab dedup would need BroadcastChannel
   * or leader election; the storage-event listener in AuthContext propagates
   * the resulting session but does not coordinate the refresh itself.
   */
  private refreshInFlight: Promise<AuthSession | null> | null = null;

  async restoreSession(): Promise<AuthSession | null> {
    if (!isBrowser()) return null;
    const identity = readIdentity();
    const accessToken = window.localStorage.getItem(STORAGE_KEY_TOKEN);
    const refreshToken = window.localStorage.getItem(STORAGE_KEY_REFRESH);
    if (!identity || !accessToken || !refreshToken) return null;
    return {
      identity,
      tokens: {
        accessToken,
        refreshToken,
        expiresAt: Date.now() + MOCK_TOKEN_TTL_MS,
      },
    };
  }

  beginLogin(_returnTo: string): void {
    // No-op: Mock login is driven by the local login form which calls
    // `persistSession` directly. `beginLogin` exists to satisfy the
    // AuthProvider contract for redirect-based providers.
  }

  async persistSession(session: AuthSession): Promise<AuthSession> {
    writeStorage(session);
    return session;
  }

  async refresh(): Promise<AuthSession | null> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = (async () => {
      const identity = readIdentity();
      if (!identity || !isBrowser()) return null;
      const tokens: TokenBundle = {
        accessToken: `mock-${Date.now()}`,
        refreshToken: window.localStorage.getItem(STORAGE_KEY_REFRESH) ?? 'mock-refresh',
        expiresAt: Date.now() + MOCK_TOKEN_TTL_MS,
      };
      const next: AuthSession = { identity, tokens };
      writeStorage(next);
      return next;
    })();
    try {
      return await this.refreshInFlight;
    } finally {
      this.refreshInFlight = null;
    }
  }

  async logout(_opts: { active: boolean }): Promise<void> {
    clearStorage();
  }
}

/**
 * Convenience factory used by the login form: turn a (userCode, userNo)
 * pair into a complete AuthSession with a synthetic token bundle. The
 * caller still needs to invoke `persistSession` to commit it.
 */
export const buildMockSession = (input: {
  userCode: string;
  userNo: string;
  locale?: string;
}): AuthSession => {
  const identity: Identity = {
    userCode: input.userCode,
    userNo: input.userNo,
    locale: input.locale ?? 'zh_CN',
    id: input.userCode,
  };
  return {
    identity,
    tokens: {
      accessToken: `mock-${Date.now()}`,
      refreshToken: `mock-refresh-${Date.now()}`,
      expiresAt: Date.now() + MOCK_TOKEN_TTL_MS,
    },
  };
};
