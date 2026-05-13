'use client';

import {
  createContext,
  useState,
  useContext,
  useCallback,
  useMemo,
  ReactNode,
  useEffect,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/utils/supabase';
import posthog from 'posthog-js';
import { getAuthProvider } from '@/libs/auth';
import { fromSupabaseUser } from '@/libs/auth/SupabaseAuthProvider';
import type { AuthSession, Identity } from '@/types/auth';

interface AuthContextType {
  token: string | null;
  user: Identity | null;
  /**
   * Persist a fresh session. Accepts both `Identity` (new path) and Supabase
   * `User` (legacy callsites in `app/auth/*`). The Supabase variant is a
   * transitional shim removed when those UI flows are deleted in PR2.
   */
  login: (token: string, user: Identity | User) => void;
  logout: () => void;
  refresh: () => void;
}

const toIdentity = (input: Identity | User): Identity => {
  if ('userCode' in input && typeof input.userCode === 'string') {
    return input;
  }
  return fromSupabaseUser(input as User);
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const readPersistedIdentity = (): Identity | null => {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(STORAGE_KEY_USER);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Identity | { id?: string; email?: string };
    if (parsed && typeof (parsed as Identity).userCode === 'string') {
      return parsed as Identity;
    }
    if (parsed && typeof (parsed as { id?: string }).id === 'string') {
      // Legacy Supabase User shape persisted before the migration.
      return fromSupabaseUser(parsed as unknown as Parameters<typeof fromSupabaseUser>[0]);
    }
    return null;
  } catch {
    return null;
  }
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [token, setToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(STORAGE_KEY_TOKEN);
  });
  const [user, setUser] = useState<Identity | null>(() => readPersistedIdentity());

  useEffect(() => {
    const provider = getAuthProvider();

    const applySession = (session: AuthSession | null): void => {
      if (!session) {
        if (typeof window !== 'undefined') {
          window.localStorage.removeItem(STORAGE_KEY_TOKEN);
          window.localStorage.removeItem(STORAGE_KEY_REFRESH);
          window.localStorage.removeItem(STORAGE_KEY_USER);
        }
        setToken(null);
        setUser(null);
        return;
      }
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY_TOKEN, session.tokens.accessToken);
        window.localStorage.setItem(STORAGE_KEY_REFRESH, session.tokens.refreshToken);
        window.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(session.identity));
      }
      if (session.identity.id) {
        posthog.identify(session.identity.id);
      }
      setToken(session.tokens.accessToken);
      setUser(session.identity);
    };

    // Restore any previously persisted session synchronously-ish.
    void provider.restoreSession().then((restored) => {
      if (restored) applySession(restored);
    });

    // Bridge Supabase's onAuthStateChange into the provider abstraction so
    // legacy OAuth/OTP flows in `app/auth/page.tsx` continue to update the
    // context. Once Supabase is removed (PR2), this bridge goes away.
    let unsubscribe: (() => void) | null = null;
    if (provider.id === 'supabase') {
      const sub = supabase.auth.onAuthStateChange((_event, session: Session | null) => {
        if (!session) {
          applySession(null);
          return;
        }
        const identity = fromSupabaseUser(session.user);
        applySession({
          identity,
          tokens: {
            accessToken: session.access_token,
            refreshToken: session.refresh_token,
            expiresAt: session.expires_at ? session.expires_at * 1000 : 0,
          },
        });
      });
      unsubscribe = () => sub.data.subscription.unsubscribe();
      void provider.refresh().catch(() => applySession(null));
    }

    // Cross-tab sync: if another tab logs out (clears user) or in (writes
    // user), reflect that here. Sungrow / Mock providers also benefit.
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== STORAGE_KEY_USER && event.key !== STORAGE_KEY_TOKEN) return;
      if (event.newValue === null) {
        applySession(null);
        return;
      }
      void provider.restoreSession().then((restored) => {
        if (restored) applySession(restored);
      });
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', onStorage);
    }

    return () => {
      unsubscribe?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    };
  }, []);

  const login = useCallback((newToken: string, newUser: Identity | User) => {
    const identity = toIdentity(newUser);
    setToken(newToken);
    setUser(identity);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY_TOKEN, newToken);
      window.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(identity));
    }
  }, []);

  const logout = useCallback(async () => {
    const provider = getAuthProvider();
    await provider.logout({ active: true });
    setToken(null);
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    const provider = getAuthProvider();
    const next = await provider.refresh();
    if (!next) return;
    setToken(next.tokens.accessToken);
    setUser(next.identity);
  }, []);

  const value = useMemo(
    () => ({ token, user, login, logout, refresh }),
    [token, user, login, logout, refresh],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
