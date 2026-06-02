import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { __resetAuthProviderForTests, getAuthProvider } from '@/libs/auth';

/**
 * Gating tests for the dev-only Mock provider escape hatch in
 * `getAuthProvider`. The single most important guarantee here is the
 * production-safety one: even with `NEXT_PUBLIC_AUTH_PROVIDER=mock` set, a
 * production build MUST still get the Sungrow provider.
 */

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_AUTH_PROVIDER = process.env['NEXT_PUBLIC_AUTH_PROVIDER'];

const setNodeEnv = (value: string): void => {
  // NODE_ENV is typed as a readonly literal union; cast through the env record
  // so tests can flip it without `any`.
  (process.env as Record<string, string | undefined>)['NODE_ENV'] = value;
};

beforeEach(() => {
  __resetAuthProviderForTests();
});

afterEach(() => {
  setNodeEnv(ORIGINAL_NODE_ENV ?? 'test');
  if (ORIGINAL_AUTH_PROVIDER === undefined) {
    delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
  } else {
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = ORIGINAL_AUTH_PROVIDER;
  }
  __resetAuthProviderForTests();
});

describe('getAuthProvider gating', () => {
  test('prod + mock flag → Sungrow (production safety: mock NEVER active in prod)', () => {
    setNodeEnv('production');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    expect(getAuthProvider().id).toBe('sungrow');
  });

  test('dev + mock flag → Mock', () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    expect(getAuthProvider().id).toBe('mock');
  });

  test('dev without flag → Sungrow', () => {
    setNodeEnv('development');
    delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
    expect(getAuthProvider().id).toBe('sungrow');
  });

  test('dev + flag=sungrow → Sungrow', () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'sungrow';
    expect(getAuthProvider().id).toBe('sungrow');
  });

  test('prod without flag → Sungrow', () => {
    setNodeEnv('production');
    delete process.env['NEXT_PUBLIC_AUTH_PROVIDER'];
    expect(getAuthProvider().id).toBe('sungrow');
  });

  test('caches the instance across calls (same reference)', () => {
    setNodeEnv('development');
    process.env['NEXT_PUBLIC_AUTH_PROVIDER'] = 'mock';
    const first = getAuthProvider();
    const second = getAuthProvider();
    expect(first).toBe(second);
  });
});
