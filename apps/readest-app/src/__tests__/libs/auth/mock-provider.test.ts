import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MOCK_DEV_TOKEN, MOCK_USER_NO } from '@/libs/auth/mockIdentity';
import { MockAuthProvider } from '@/libs/auth/MockAuthProvider';

// The mock provider must NOT touch Supabase / GoTrue at all (that was the
// source of the existing-account login deadlock + the "Multiple GoTrueClient
// instances detected" warning). We spy on @supabase/supabase-js.createClient to
// assert it is NEVER called from this module's login/refresh/logout paths.
const { createClientSpy } = vi.hoisted(() => ({
  createClientSpy: vi.fn(() => {
    throw new Error('MockAuthProvider must not construct a Supabase client');
  }),
}));

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientSpy,
}));

beforeEach(() => {
  window.localStorage.clear();
  createClientSpy.mockClear();

  const assignSpy = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign: assignSpy, origin: 'http://localhost:8081' },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MockAuthProvider', () => {
  test('id is the dev-only mock literal', () => {
    expect(new MockAuthProvider().id).toBe('mock');
  });

  test('beginLogin persists the fixed mock session and navigates — no Supabase', async () => {
    await new MockAuthProvider().beginLogin('/library');

    // Persisted access token is the FIXED mock token (recognised by the server
    // short-circuit), NOT a Supabase access token.
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    expect(window.localStorage.getItem('refresh_token')).toBe(MOCK_DEV_TOKEN);

    const user = JSON.parse(window.localStorage.getItem('user') ?? 'null');
    expect(user.userCode).toBe('tester');
    // userNo must be the deterministic data-ownership constant so the operator
    // can pre-seed data for it.
    expect(user.userNo).toBe(MOCK_USER_NO);
    expect(user.locale).toBe('zh_CN');
    expect(user.id).toBe('tester');

    expect(window.location.assign).toHaveBeenCalledWith('/library');
    // The whole point of the rewrite: zero Supabase usage.
    expect(createClientSpy).not.toHaveBeenCalled();
  });

  test('beginLogin is idempotent — re-login after cleared storage still logs in + navigates', async () => {
    // First login.
    await new MockAuthProvider().beginLogin('/');
    // Simulate the reported scenario: user cleared local storage, logs in again.
    window.localStorage.clear();

    await new MockAuthProvider().beginLogin('/');

    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    expect(JSON.parse(window.localStorage.getItem('user') ?? 'null').userNo).toBe(MOCK_USER_NO);
    expect(window.location.assign).toHaveBeenLastCalledWith('/');
    expect(createClientSpy).not.toHaveBeenCalled();
  });

  test('beginLogin defaults returnTo to "/" when empty', async () => {
    await new MockAuthProvider().beginLogin('');
    expect(window.location.assign).toHaveBeenCalledWith('/');
  });

  test('restoreSession returns the persisted session', async () => {
    window.localStorage.setItem('token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('refresh_token', MOCK_DEV_TOKEN);
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'tester', userNo: MOCK_USER_NO, locale: 'zh_CN', id: 'tester' }),
    );

    const session = await new MockAuthProvider().restoreSession();
    expect(session?.identity.userCode).toBe('tester');
    expect(session?.identity.userNo).toBe(MOCK_USER_NO);
    expect(session?.tokens.accessToken).toBe(MOCK_DEV_TOKEN);
    expect(createClientSpy).not.toHaveBeenCalled();
  });

  test('restoreSession returns null when storage is empty', async () => {
    const session = await new MockAuthProvider().restoreSession();
    expect(session).toBeNull();
  });

  test('refresh re-writes the fixed mock session when one is persisted', async () => {
    window.localStorage.setItem('token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('refresh_token', MOCK_DEV_TOKEN);
    window.localStorage.setItem(
      'user',
      JSON.stringify({ userCode: 'tester', userNo: MOCK_USER_NO, locale: 'zh_CN', id: 'tester' }),
    );

    const next = await new MockAuthProvider().refresh();
    expect(next?.tokens.accessToken).toBe(MOCK_DEV_TOKEN);
    expect(next?.identity.userNo).toBe(MOCK_USER_NO);
    expect(window.localStorage.getItem('token')).toBe(MOCK_DEV_TOKEN);
    expect(createClientSpy).not.toHaveBeenCalled();
  });

  test('refresh returns null when no session is persisted', async () => {
    const next = await new MockAuthProvider().refresh();
    expect(next).toBeNull();
  });

  test('logout clears storage — no Supabase signOut', async () => {
    window.localStorage.setItem('token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('refresh_token', MOCK_DEV_TOKEN);
    window.localStorage.setItem('user', '{"userCode":"tester"}');

    await new MockAuthProvider().logout({ active: true });
    expect(window.localStorage.getItem('token')).toBeNull();
    expect(window.localStorage.getItem('refresh_token')).toBeNull();
    expect(window.localStorage.getItem('user')).toBeNull();
    expect(createClientSpy).not.toHaveBeenCalled();
  });
});
