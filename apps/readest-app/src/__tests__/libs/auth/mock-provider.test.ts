import { describe, test, expect, beforeEach } from 'vitest';
import { MockAuthProvider } from '@/libs/auth/MockAuthProvider';
import type { AuthSession } from '@/types/auth';

describe('MockAuthProvider', () => {
  let provider: MockAuthProvider;

  beforeEach(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.clear();
    }
    provider = new MockAuthProvider();
  });

  test('id is "mock"', () => {
    expect(provider.id).toBe('mock');
  });

  test('restoreSession returns null when nothing is persisted', async () => {
    const session = await provider.restoreSession();
    expect(session).toBeNull();
  });

  test('persistSession writes identity + tokens to localStorage', async () => {
    const session: AuthSession = {
      identity: {
        userCode: 'zhangsan',
        userNo: '99999999',
        locale: 'zh_CN',
        id: 'zhangsan',
      },
      tokens: {
        accessToken: 'mock-access',
        refreshToken: 'mock-refresh',
        expiresAt: Date.now() + 3600_000,
      },
    };

    const persisted = await provider.persistSession(session);

    expect(persisted.identity.userCode).toBe('zhangsan');
    expect(localStorage.getItem('token')).toBe('mock-access');
    expect(localStorage.getItem('refresh_token')).toBe('mock-refresh');
    const storedUser = JSON.parse(localStorage.getItem('user') ?? 'null');
    expect(storedUser?.userCode).toBe('zhangsan');
    expect(storedUser?.userNo).toBe('99999999');
  });

  test('restoreSession returns previously persisted session', async () => {
    const session: AuthSession = {
      identity: { userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1000 },
    };
    await provider.persistSession(session);

    const restored = await provider.restoreSession();
    expect(restored?.identity.userCode).toBe('u');
    expect(restored?.tokens.accessToken).toBe('a');
  });

  test('refresh extends expiry but keeps identity', async () => {
    const session: AuthSession = {
      identity: { userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1000 },
    };
    await provider.persistSession(session);

    const refreshed = await provider.refresh();
    expect(refreshed).not.toBeNull();
    expect(refreshed!.identity.userCode).toBe('u');
    expect(refreshed!.tokens.expiresAt).toBeGreaterThan(session.tokens.expiresAt);
  });

  test('refresh returns null when no session exists', async () => {
    const result = await provider.refresh();
    expect(result).toBeNull();
  });

  test('logout clears localStorage on both active and passive paths', async () => {
    const session: AuthSession = {
      identity: { userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1000 },
    };
    await provider.persistSession(session);

    await provider.logout({ active: false });
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();

    // Active logout from a clean state should be a no-op (no throw).
    await expect(provider.logout({ active: true })).resolves.not.toThrow();
  });

  test('concurrent refresh() calls share the same in-flight result (dedup)', async () => {
    const session: AuthSession = {
      identity: { userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1000 },
    };
    await provider.persistSession(session);

    const [first, second] = await Promise.all([provider.refresh(), provider.refresh()]);
    // Both callers observe the same AuthSession object — proves a single
    // refresh ran rather than two independent ones with different timestamps.
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).toBe(second);
  });

  test('a refresh after the previous one settles starts a fresh run', async () => {
    const session: AuthSession = {
      identity: { userCode: 'u', userNo: '1', locale: 'zh_CN', id: 'u' },
      tokens: { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1000 },
    };
    await provider.persistSession(session);

    const first = await provider.refresh();
    const second = await provider.refresh();
    expect(first).not.toBe(second);
    // Both produced fresh sessions
    expect(first?.tokens.accessToken).toMatch(/^mock-/);
    expect(second?.tokens.accessToken).toMatch(/^mock-/);
  });
});
