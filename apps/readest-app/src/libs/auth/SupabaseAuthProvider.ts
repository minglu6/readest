import type { User } from '@supabase/supabase-js';
import { supabase } from '@/utils/supabase';
import type { AuthProvider, AuthSession, Identity, TokenBundle } from '@/types/auth';

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const isBrowser = (): boolean => typeof window !== 'undefined';

/**
 * Build an `Identity` from a Supabase `User`. We preserve the legacy
 * Supabase fields (`id`, `email`, `user_metadata`) so the 100+ existing
 * `useAuth().user.*` call sites keep compiling.
 */
const fromSupabaseUser = (user: User): Identity => ({
  userCode: (user.user_metadata?.['preferred_username'] as string | undefined) ?? user.id,
  userNo: (user.user_metadata?.['user_no'] as string | undefined) ?? '',
  locale: (user.user_metadata?.['locale'] as string | undefined) ?? 'en',
  id: user.id,
  email: user.email,
  user_metadata: user.user_metadata,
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
    const parsed = JSON.parse(rawUser) as Identity | (User & { userCode?: string });
    const identity: Identity =
      'userCode' in parsed && typeof parsed.userCode === 'string'
        ? (parsed as Identity)
        : fromSupabaseUser(parsed as User);
    return {
      identity,
      tokens: { accessToken, refreshToken, expiresAt: 0 },
    };
  } catch {
    return null;
  }
};

/**
 * Thin wrapper around Supabase auth that exposes the same `AuthProvider`
 * surface as `MockAuthProvider` / `SungrowSSOProvider`. Keeps the legacy
 * Supabase flows working unchanged behind the new abstraction; the
 * actual UI-driven login (`signInWithOAuth`, OTP, etc.) still lives in
 * `app/auth/page.tsx` and calls `persistSession` via `useAuth().login`.
 */
export class SupabaseAuthProvider implements AuthProvider {
  readonly id = 'supabase' as const;

  async restoreSession(): Promise<AuthSession | null> {
    return readPersisted();
  }

  beginLogin(_returnTo: string): void {
    // No-op: Supabase login is driven by `app/auth/page.tsx` (`signInWith*`).
    // This provider only owns storage + refresh + logout for now.
  }

  async persistSession(session: AuthSession): Promise<AuthSession> {
    writeStorage(session);
    return session;
  }

  async refresh(): Promise<AuthSession | null> {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data?.session) return null;
      const tokens: TokenBundle = {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at ? data.session.expires_at * 1000 : 0,
      };
      const session: AuthSession = {
        identity: fromSupabaseUser(data.session.user),
        tokens,
      };
      writeStorage(session);
      return session;
    } catch {
      return null;
    }
  }

  async logout(_opts: { active: boolean }): Promise<void> {
    try {
      await supabase.auth.refreshSession();
    } catch {
      // ignore — we're tearing down anyway
    }
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore — local cleanup still required
    }
    clearStorage();
  }
}

export { fromSupabaseUser };
