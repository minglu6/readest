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

export type UserRole = 'SUPER_ADMIN' | 'NORMAL_USER';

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
