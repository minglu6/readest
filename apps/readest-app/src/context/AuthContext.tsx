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
import posthog from 'posthog-js';
import { getAuthProvider } from '@/libs/auth';
import type { AuthSession, Identity } from '@/types/auth';

interface AuthContextType {
  token: string | null;
  user: Identity | null;
  /**
   * Persist a fresh session — used by the login form (Mock) and the SSO
   * callback page (Sungrow). The provider's `persistSession` writes
   * localStorage; this just mirrors the state into React.
   */
  login: (token: string, user: Identity) => void;
  /**
   * Returns `true` when the auth provider started a browser redirect to the
   * IdP logout URL (caller must not navigate). `false` means local cleanup
   * only — caller should send the user to `/auth`.
   */
  logout: () => Promise<boolean>;
  refresh: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY_TOKEN = 'token';
const STORAGE_KEY_REFRESH = 'refresh_token';
const STORAGE_KEY_USER = 'user';

const readPersistedIdentity = (): Identity | null => {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(STORAGE_KEY_USER);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Identity>;
    if (parsed && typeof parsed.userCode === 'string') {
      return parsed as Identity;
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

    // Cross-tab sync: if another tab logs out (clears user) or in (writes
    // user), reflect that here. Works for both Mock and Sungrow providers.
    //
    // Limitation: this propagates the session *result* across tabs but does
    // not coordinate refresh attempts — two tabs hitting an expired token
    // simultaneously could each call provider.refresh(); the in-flight lock
    // inside the provider dedups within a tab, but cross-tab refresh storms
    // remain possible. A BroadcastChannel / leader election would close the
    // gap; not in PR4 scope.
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
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', onStorage);
      }
    };
  }, []);

  const login = useCallback((newToken: string, newUser: Identity) => {
    setToken(newToken);
    setUser(newUser);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_KEY_TOKEN, newToken);
      window.localStorage.setItem(STORAGE_KEY_USER, JSON.stringify(newUser));
    }
  }, []);

  const logout = useCallback(async (): Promise<boolean> => {
    const provider = getAuthProvider();
    const redirected = await provider.logout({ active: true });
    setToken(null);
    setUser(null);
    return redirected;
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
