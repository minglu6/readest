/**
 * Mock-user roster for dev / test.
 *
 * Lives in its OWN file (not `libs/auth.ts`) because:
 *
 * 1. `libs/auth.ts` now imports `@/db/client` for the production
 *    admin_users lookup. `pg` is a Node-only dep — importing the auth
 *    module into a client bundle (which `<UserSwitcher>` does to read the
 *    mock-user roster) drags `pg` into the browser graph and breaks the
 *    Next.js build.
 *
 * 2. This file is **pure data** — no DB, no React, no Node APIs — so it
 *    can be imported from any component or route safely.
 *
 * Adding/removing mock users only needs to happen here; the resolver in
 * `libs/auth.ts` imports `MOCK_USERS` and the UI imports `listMockUsersForUI`.
 */

import type { SecrecyLevel } from './business';

/**
 * `CURATOR` is the策展 (curate) role — competitive-research #5:运营位
 * (书单/精选/置顶/成员) is decoupled from书目录入 (上传/编辑/删除书). A CURATOR may
 * run the full collection workflow + browse books **filtered by visibility**,
 * but can never upload / edit / delete book metadata. See `auth.ts`
 * `canCurate` / `canManageBooks` for the gate helpers that encode this split.
 */
export type UserRole = 'SUPER_ADMIN' | 'CURATOR' | 'NORMAL_USER';

export type MockUserDefinition = {
  userCode: string;
  /** `'mock-' + userCode` to keep audit rows distinguishable from real iSungrow IDs. */
  userNo: string;
  roles: UserRole[];
  departments: string[];
  maxSecrecy: SecrecyLevel;
};

export const MOCK_USERS: Record<string, MockUserDefinition> = {
  admin: {
    userCode: 'admin',
    userNo: 'mock-admin',
    roles: ['SUPER_ADMIN'],
    departments: ['*'],
    maxSecrecy: 3,
  },
  alice: {
    userCode: 'alice',
    userNo: 'mock-alice',
    roles: ['NORMAL_USER'],
    departments: ['HR'],
    maxSecrecy: 1,
  },
  bob: {
    userCode: 'bob',
    userNo: 'mock-bob',
    roles: ['NORMAL_USER'],
    departments: ['ENG'],
    maxSecrecy: 2,
  },
  // 策展 (curator) dev user: can run the full书单 workflow but books are
  // visibility-scoped (ENG dept, maxSecrecy 1) — so cross-dept / above-secrecy
  // books are invisible to carol, both in the admin list AND when adding them
  // to a collection. Used to exercise the CURATOR RBAC slice locally
  // (X-Mock-User: carol / mock-user=carol cookie).
  carol: {
    userCode: 'carol',
    userNo: 'mock-carol',
    roles: ['CURATOR'],
    departments: ['ENG'],
    maxSecrecy: 1,
  },
};

export type MockUserRow = {
  userCode: string;
  /** First department code, or `'*'` when the user is company-wide. */
  primaryDepartment: string;
  maxSecrecy: SecrecyLevel;
};

export function listMockUsersForUI(): ReadonlyArray<MockUserRow> {
  return Object.values(MOCK_USERS).map((u) => ({
    userCode: u.userCode,
    primaryDepartment: u.departments[0] ?? '*',
    maxSecrecy: u.maxSecrecy,
  }));
}

/**
 * True when `userCode` is one of the dev/test mock identities (admin / alice /
 * bob / carol). The AdminLayout top bar uses this to decide between the mock
 * switcher (a mock identity) and the static current-user display (a REAL SSO
 * user): a real iSungrow login in dev — e.g. `lightmanlu` — is NOT a mock user,
 * so the switcher hides and the layout matches production.
 */
export function isMockUserCode(userCode: string | null | undefined): boolean {
  return !!userCode && Object.hasOwn(MOCK_USERS, userCode);
}
