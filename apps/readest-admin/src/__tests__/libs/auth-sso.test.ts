/**
 * `resolveUserFromRequest` SSO path — production-mode behaviour + admin_users
 * lookup.
 *
 * The default vitest env is `NODE_ENV='test'`, which the resolver treats as
 * dev (mock fallback enabled). To exercise the production-only branch we
 * manually flip `NODE_ENV='production'` for each test and restore it after.
 *
 * The `admin_users` PG lookup is exercised against a stub `Db` that returns
 * pre-canned rows — this keeps the test free of a live database while still
 * verifying the column-→-UserPermissions mapping.
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

import { resolveUserFromRequest } from '@/libs/auth';
import type { Db } from '@/db/client';
import type { AdminUserRow } from '@/db/schema';

type StubRow = AdminUserRow;

function stubDb(rowsByKey: {
  byUserCode?: Record<string, StubRow>;
  byUserNo?: Record<string, StubRow>;
}) {
  const byUserCode = rowsByKey.byUserCode ?? {};
  const byUserNo = rowsByKey.byUserNo ?? {};

  // The resolver uses drizzle's `db.select().from(adminUsers).where(eq(...))`.
  // We mimic just enough of that builder to return canned rows by the
  // `eq()` literal value.
  const select = () => ({
    from: (_table: unknown) => ({
      where: (cond: unknown) => {
        // drizzle's `eq` produces a SQL object — we sniff at the right value
        // by walking the object until we find a string we recognise.
        const literal = extractLiteralFromEq(cond);
        if (literal == null) return Promise.resolve([]);
        const row = byUserCode[literal] ?? byUserNo[literal];
        return Promise.resolve(row ? [row] : []);
      },
    }),
  });
  return { select } as unknown as Db;
}

function extractLiteralFromEq(cond: unknown): string | null {
  // The literal value is one of the params of the SQL Chunk; walk till we hit
  // a string. Drizzle's internals vary across versions, so be defensive.
  const seen = new Set<unknown>();
  const stack: unknown[] = [cond];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (cur == null || typeof cur !== 'object' || seen.has(cur)) continue;
    seen.add(cur);
    for (const value of Object.values(cur)) {
      if (typeof value === 'string' && value.length > 0 && !/^[\s,()=`'$"]+$/.test(value)) {
        // Skip well-known SQL fragments
        if (value === 'user_code' || value === 'user_no' || value === 'admin_users') continue;
        return value;
      }
      if (typeof value === 'object' && value !== null) stack.push(value);
    }
  }
  return null;
}

const SAMPLE_ROW: StubRow = {
  userCode: 'lightmanlu',
  userNo: '10041885',
  role: 'super_admin',
  departments: ['*'],
  maxSecrecy: 3,
  createdAt: new Date('2026-05-19T00:00:00Z'),
  createdBy: 'self-seed',
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('resolveUserFromRequest — SSO cookie path', () => {
  test('returns null in production when no SSO cookie + no mock', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const req = new Request('http://localhost/books', {
      headers: { cookie: 'mock-user=admin' /* mock IGNORED in production */ },
    });
    const user = await resolveUserFromRequest(req);
    expect(user).toBeNull();
  });

  test('production: SSO cookie + sso-user resolves via admin_users', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const dbOverride = stubDb({
      byUserNo: { '10041885': SAMPLE_ROW },
    });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'lightmanlu',
        userNo: '10041885',
        locale: 'zh_CN',
        id: 'lightmanlu',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: {
        cookie: `sso-access-token=ACCESS; sso-user=${userJson}`,
      },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    expect(user?.userCode).toBe('lightmanlu');
    expect(user?.userNo).toBe('10041885');
    expect(user?.roles).toContain('SUPER_ADMIN');
    expect(user?.departments).toEqual(['*']);
    expect(user?.maxSecrecy).toBe(3);
  });

  test('SSO sso-user `username` surfaces as displayName (Chinese name)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const dbOverride = stubDb({ byUserNo: { '10041885': SAMPLE_ROW } });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'luming2',
        userNo: '10041885',
        locale: 'zh_CN',
        id: 'luming2',
        username: '卢明',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: { cookie: `sso-access-token=ACCESS; sso-user=${userJson}` },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    // The admin_users row keys on userNo, so userCode comes from the DB row;
    // the Chinese name is grafted from the cookie identity for display.
    expect(user?.displayName).toBe('卢明');
  });

  // 2026-06 smoke-test phase: SSO admission opened up. An SSO user whose userNo
  // is NOT in admin_users no longer resolves to null — the resolver falls back
  // to a default identity (userCode/userNo from the SSO identity cookie,
  // roles=['NORMAL_USER'], departments=['*'], maxSecrecy=3) so any SSO-logged-in
  // user is a valid, non-null user. displayName falls back to userCode when the
  // identity carries no `username`.
  test('production: SSO cookie present but userNo not in admin_users → fallback identity', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const dbOverride = stubDb({ byUserNo: {} });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'someone',
        userNo: '99999999',
        locale: 'zh_CN',
        id: 'someone',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: { cookie: `sso-access-token=ACCESS; sso-user=${userJson}` },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    expect(user).not.toBeNull();
    expect(user?.userCode).toBe('someone');
    expect(user?.userNo).toBe('99999999');
    expect(user?.roles).toEqual(['NORMAL_USER']);
    expect(user?.departments).toEqual(['*']);
    expect(user?.maxSecrecy).toBe(3);
    expect(user?.displayName).toBe('someone');
  });

  test('production: mock-user cookie is IGNORED', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const req = new Request('http://localhost/books', {
      headers: { cookie: 'mock-user=admin' },
    });
    const user = await resolveUserFromRequest(req);
    expect(user).toBeNull();
  });

  test('dev: mock-user cookie still works (legacy path)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const req = new Request('http://localhost/books', {
      headers: { cookie: 'mock-user=alice' },
    });
    const user = await resolveUserFromRequest(req);
    expect(user?.userCode).toBe('alice');
    expect(user?.userNo).toBe('mock-alice');
  });

  test('dev: SSO cookie still preferred over mock (if both present)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const dbOverride = stubDb({ byUserNo: { '10041885': SAMPLE_ROW } });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'lightmanlu',
        userNo: '10041885',
        locale: 'zh_CN',
        id: 'lightmanlu',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: {
        cookie: `sso-access-token=ACCESS; sso-user=${userJson}; mock-user=alice`,
      },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    expect(user?.userCode).toBe('lightmanlu');
  });
});

describe('admin_users role mapping', () => {
  test('curator role maps to CURATOR (and not SUPER_ADMIN)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const row: StubRow = {
      ...SAMPLE_ROW,
      userCode: 'carol-prod',
      userNo: '20000099',
      role: 'curator',
      departments: ['ENG'],
      maxSecrecy: 1,
    };
    const dbOverride = stubDb({ byUserNo: { '20000099': row } });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'carol-prod',
        userNo: '20000099',
        locale: 'zh_CN',
        id: 'carol-prod',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: { cookie: `sso-access-token=ACCESS; sso-user=${userJson}` },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    expect(user?.roles).toContain('CURATOR');
    expect(user?.roles).not.toContain('SUPER_ADMIN');
    expect(user?.departments).toEqual(['ENG']);
    expect(user?.maxSecrecy).toBe(1);
  });

  test('non-super_admin role maps to NORMAL_USER (for future role grades)', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const row: StubRow = {
      ...SAMPLE_ROW,
      userCode: 'editor1',
      userNo: '20000001',
      role: 'editor',
      departments: ['ENG'],
      maxSecrecy: 1,
    };
    const dbOverride = stubDb({
      byUserNo: { '20000001': row },
    });
    const userJson = encodeURIComponent(
      JSON.stringify({
        userCode: 'editor1',
        userNo: '20000001',
        locale: 'zh_CN',
        id: 'editor1',
      }),
    );
    const req = new Request('http://localhost/books', {
      headers: { cookie: `sso-access-token=ACCESS; sso-user=${userJson}` },
    });
    const user = await resolveUserFromRequest(req, { dbOverride });
    expect(user?.roles).toContain('NORMAL_USER');
    expect(user?.roles).not.toContain('SUPER_ADMIN');
    expect(user?.departments).toEqual(['ENG']);
    expect(user?.maxSecrecy).toBe(1);
  });
});

describe('audit row authoring uses userNo not userCode', () => {
  test('mock users carry the `mock-` prefix in userNo', async () => {
    // Mock users in dev carry `mock-` prefixed userNo so audit rows
    // can never collide with real numeric iSungrow IDs.
    vi.stubEnv('NODE_ENV', 'development');
    const req = new Request('http://localhost/books', {
      headers: { 'X-Mock-User': 'admin' },
    });
    const user = await resolveUserFromRequest(req);
    expect(user?.userNo).toBe('mock-admin');
    expect(user?.userNo.startsWith('mock-')).toBe(true);
  });
});
