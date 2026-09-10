import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({ __mock: 'supabase-admin' })),
}));

import { createClient } from '@supabase/supabase-js';

import {
  __resetSupabaseAdminForTests,
  buildUserContext,
  getSupabaseAdmin,
  scopeToUser,
  type UserContext,
} from '@/utils/supabaseAdmin';

const SUPABASE_URL_KEY = 'NEXT_PUBLIC_SUPABASE_URL';
const SUPABASE_RUNTIME_URL_KEY = 'SUPABASE_URL';
const SUPABASE_SERVICE_KEY = 'SUPABASE_SERVICE_ROLE_KEY';

beforeEach(() => {
  __resetSupabaseAdminForTests();
  vi.mocked(createClient).mockClear();
  delete process.env[SUPABASE_RUNTIME_URL_KEY];
  process.env[SUPABASE_URL_KEY] = 'https://example.supabase.co';
  process.env[SUPABASE_SERVICE_KEY] = 'service-role-secret';
});

afterEach(() => {
  __resetSupabaseAdminForTests();
  delete process.env[SUPABASE_URL_KEY];
  delete process.env[SUPABASE_RUNTIME_URL_KEY];
  delete process.env[SUPABASE_SERVICE_KEY];
});

describe('getSupabaseAdmin', () => {
  test('throws when both SUPABASE_URL and NEXT_PUBLIC_SUPABASE_URL are missing', () => {
    delete process.env[SUPABASE_URL_KEY];
    delete process.env[SUPABASE_RUNTIME_URL_KEY];
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_URL/);
  });

  test('prefers runtime SUPABASE_URL over NEXT_PUBLIC_SUPABASE_URL', () => {
    process.env[SUPABASE_RUNTIME_URL_KEY] = 'http://kong:8000';
    getSupabaseAdmin();
    const [url] = vi.mocked(createClient).mock.calls[0]!;
    expect(url).toBe('http://kong:8000');
  });

  test('throws when SUPABASE_SERVICE_ROLE_KEY is missing', () => {
    delete process.env[SUPABASE_SERVICE_KEY];
    expect(() => getSupabaseAdmin()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  test('passes URL + service key to createClient with persistSession disabled', () => {
    getSupabaseAdmin();

    expect(createClient).toHaveBeenCalledTimes(1);
    const [url, key, options] = vi.mocked(createClient).mock.calls[0]!;
    expect(url).toBe('https://example.supabase.co');
    expect(key).toBe('service-role-secret');
    expect(options).toMatchObject({
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  });

  test('caches the client across calls (singleton)', () => {
    const a = getSupabaseAdmin();
    const b = getSupabaseAdmin();
    expect(a).toBe(b);
    expect(createClient).toHaveBeenCalledTimes(1);
  });
});

describe('buildUserContext', () => {
  test('extracts userNo / userCode / locale from Identity', () => {
    const ctx = buildUserContext({
      userCode: 'zhangsan',
      userNo: '99999999',
      locale: 'zh_CN',
      id: 'zhangsan',
    });
    expect(ctx).toEqual({
      userNo: '99999999',
      userCode: 'zhangsan',
      locale: 'zh_CN',
    });
  });
});

describe('scopeToUser', () => {
  test('calls .eq with user_id and ctx.userNo, returns the chained query', () => {
    const eq = vi.fn().mockImplementation(() => query);
    const query = { eq };
    const ctx: UserContext = { userNo: '99999999', userCode: 'zhangsan', locale: 'zh_CN' };

    const result = scopeToUser(query, ctx);

    expect(eq).toHaveBeenCalledWith('user_id', '99999999');
    expect(result).toBe(query);
  });
});
