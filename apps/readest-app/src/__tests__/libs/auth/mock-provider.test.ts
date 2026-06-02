import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

// Mock @supabase/supabase-js so the provider's local sign-in can be driven
// without a running gotrue instance.
const signInWithPassword = vi.fn();
const signUp = vi.fn();
const refreshSession = vi.fn();
const signOut = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { signInWithPassword, signUp, refreshSession, signOut },
  }),
}));

import { MOCK_DEV_TOKEN, MOCK_USER_NO } from '@/libs/auth/mockIdentity';
import { MOCK_EMAIL, MOCK_PASSWORD, MockAuthProvider } from '@/libs/auth/MockAuthProvider';

const SUPA_USER_ID = '11111111-2222-3333-4444-555555555555';

beforeEach(() => {
  window.localStorage.clear();
  signInWithPassword.mockReset();
  signUp.mockReset();
  refreshSession.mockReset();
  signOut.mockReset();
  process.env['NEXT_PUBLIC_SUPABASE_URL'] = 'http://localhost:8000';
  process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] = 'anon-key';

  const assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign: assignSpy, origin: 'http://localhost:8081' },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const sessionFixture = {
  access_token: 'sb-access',
  refresh_token: 'sb-refresh',
  user: { id: SUPA_USER_ID },
};

describe('MockAuthProvider', () => {
  test('id is the dev-only mock literal', () => {
    expect(new MockAuthProvider().id).toBe('mock');
  });

  test('beginLogin persists the FIXED mock token + deterministic userNo', async () => {
    signInWithPassword.mockResolvedValueOnce({ data: { session: sessionFixture }, error: null });

    await new MockAuthProvider().beginLogin('/library');

    expect(signInWithPassword).toHaveBeenCalledWith({
      email: MOCK_EMAIL,
      password: MOCK_PASSWORD,
    });
    // The persisted access token must be the FIXED mock token (recognised by
    // the server short-circuit), NOT the Supabase access token.
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    // Supabase refresh token is kept for parity.
    expect(window.localStorage.getItem('refresh_token')).toBe('sb-refresh');
    const user = JSON.parse(window.localStorage.getItem('user') ?? 'null');
    expect(user.userCode).toBe('tester');
    // userNo must be the deterministic data-ownership constant so the operator
    // can pre-seed data for it.
    expect(user.userNo).toBe(MOCK_USER_NO);
    expect(window.location.assign).toHaveBeenCalledWith('/library');
  });

  test('beginLogin signs up then continues when account is missing', async () => {
    signInWithPassword.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'Invalid login credentials' },
    });
    signUp.mockResolvedValueOnce({ data: { session: sessionFixture }, error: null });

    await new MockAuthProvider().beginLogin('/');

    expect(signUp).toHaveBeenCalledWith({ email: MOCK_EMAIL, password: MOCK_PASSWORD });
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    expect(window.localStorage.getItem('refresh_token')).toBe('sb-refresh');
  });

  test('beginLogin still boots the mock session when local Supabase is unreachable', async () => {
    signInWithPassword.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await new MockAuthProvider().beginLogin('/');

    // Even with Supabase down, the fixed mock session is persisted so the UI
    // boots and the server short-circuit accepts the token.
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    const user = JSON.parse(window.localStorage.getItem('user') ?? 'null');
    expect(user.userNo).toBe(MOCK_USER_NO);
    warnSpy.mockRestore();
  });

  test('restoreSession returns the persisted session', async () => {
    window.localStorage.setItem('token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('refresh_token', 'sb-refresh');
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'tester', userNo: MOCK_USER_NO, locale: 'zh_CN', id: 'tester' }),
    );

    const session = await new MockAuthProvider().restoreSession();
    expect(session?.identity.userCode).toBe('tester');
    expect(session?.identity.userNo).toBe(MOCK_USER_NO);
    expect(session?.tokens.accessToken).toBe(MOCK_DEV_TOKEN);
  });

  test('restoreSession returns null when storage is empty', async () => {
    const session = await new MockAuthProvider().restoreSession();
    expect(session).toBeNull();
  });

  test('refresh keeps the fixed mock token and updates the supabase refresh token', async () => {
    window.localStorage.setItem('refresh_token', 'sb-refresh');
    refreshSession.mockResolvedValueOnce({
      data: {
        session: {
          access_token: 'new-access',
          refresh_token: 'new-refresh',
          user: { id: SUPA_USER_ID },
        },
      },
      error: null,
    });

    const next = await new MockAuthProvider().refresh();
    // Access token stays the fixed mock token regardless of Supabase refresh.
    expect(next?.tokens.accessToken).toBe(MOCK_DEV_TOKEN);
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    expect(window.localStorage.getItem('refresh_token')).toBe('new-refresh');
  });

  test('refresh still returns the mock session when Supabase refresh fails', async () => {
    window.localStorage.setItem('refresh_token', 'sb-refresh');
    refreshSession.mockResolvedValueOnce({
      data: { session: null },
      error: { message: 'expired' },
    });

    const next = await new MockAuthProvider().refresh();
    // Mock session does not depend on the Supabase token, so it survives.
    expect(next?.tokens.accessToken).toBe(MOCK_DEV_TOKEN);
    expect(window.localStorage.getItem('refresh_token')).toBe('sb-refresh');
  });

  test('refresh returns null when no refresh token is stored', async () => {
    const next = await new MockAuthProvider().refresh();
    expect(next).toBeNull();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  test('logout clears storage and signs the client out', async () => {
    window.localStorage.setItem('token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('refresh_token', 'sb-refresh');
    window.localStorage.setItem('user', '{"userCode":"tester"}');
    signOut.mockResolvedValueOnce({ error: null });

    await new MockAuthProvider().logout({ active: true });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
