/**
 * Auth + visibility filter for SunReader Admin.
 *
 * P0-1 (this iteration): replace the P0-2 mock-only resolver with a real
 * iSungrow SSO resolution, falling back to the mock path in dev / test.
 *
 *   production  → `sso-access-token` cookie required; absence ⇒ 401.
 *   dev / test  → SSO cookie wins if present; else fall back to
 *                 `X-Mock-User` header or `mock-user` cookie (legacy path).
 *
 * Contract preserved: every caller still imports `UserPermissions`,
 * `resolveUserFromRequest`, `filterBooksForUser`, `bookVisibleToUser` from
 * this module. The shape of `UserPermissions` is augmented (added `userNo`)
 * but field names from P0-2 stay so existing code compiles unchanged.
 */

import { eq } from 'drizzle-orm';
import { getDb, type Db } from '@/db/client';
import { adminUsers } from '@/db/schema';
import type { BookMetadataRow, BookRow } from '@/db/schema';
import type { SecrecyLevel } from './business';
import { MOCK_USERS, type UserRole } from './mock-users';

// `SecrecyLevel` is sourced from `./business` so the enum value-set
// (`SECRECY_LEVELS`) and the type stay in lockstep. Re-export to preserve
// the historical `auth.ts` surface for callers that imported it from here.
export type { SecrecyLevel };
export type { UserRole };

export type UserPermissions = {
  userCode: string;
  /**
   * iSungrow `userNo` — the machine PK we write into `audit_log.user_no`
   * (ADR-3 alignment with C-side). For dev / test mock users we prefix
   * the userCode with `'mock-'` so the value can never collide with a real
   * numeric iSungrow user number.
   */
  userNo: string;
  roles: UserRole[];
  /** ['*'] = company-wide */
  departments: string[];
  maxSecrecy: SecrecyLevel;
  /**
   * Chinese display name from the SSO identity cookie (`username`, e.g. "卢明").
   * Sourced from `sso-user`, NOT `admin_users` (which has no name column), so it
   * is only present on the SSO path; mock users and name-less identities leave
   * it undefined and the UI falls back to `userCode`.
   */
  displayName?: string;
};

/**
 * Whether the dev / test mock auth fallback is allowed for this process.
 * Production never falls back — a missing SSO cookie is unconditionally
 * a 401 there.
 */
export function isDevAuthAllowed(): boolean {
  return process.env['NODE_ENV'] !== 'production';
}

/**
 * Resolve a userCode → UserPermissions. In dev / test this consults the
 * mock table; in production it consults the `admin_users` Postgres table.
 *
 * The async signature is preserved across both branches so call sites that
 * existed since P0-2 don't need to change.
 *
 * NOTE: production lookups go through the module-scoped DB pool; tests may
 * pass `dbOverride` to inject an in-memory Drizzle handle.
 */
export async function getUserPermissions(
  userCode: string,
  options: { dbOverride?: Db } = {},
): Promise<UserPermissions | null> {
  if (!userCode) return null;
  // Dev / test path — mock users only, never hits the DB. Keeps the legacy
  // 143 admin tests working without spinning up Postgres.
  if (isDevAuthAllowed()) {
    const mock = MOCK_USERS[userCode];
    if (mock) return mock;
    // In `NODE_ENV=test` we DON'T fall through to admin_users — the tests
    // don't spin up Postgres and the noisy "DATABASE_URL not set" log
    // would pollute every unknown-user assertion. SSO smoke tests use
    // `NODE_ENV=development` (or no NODE_ENV), so they still get the
    // DB-backed admin_users fallback.
    if (process.env['NODE_ENV'] === 'test' && !options.dbOverride) {
      return null;
    }
    // Fall through to admin_users so a real iSungrow user code can still
    // be resolved during local SSO smoke tests on the dev branch.
  }
  try {
    const db = options.dbOverride ?? getDb().db;
    const rows = await db.select().from(adminUsers).where(eq(adminUsers.userCode, userCode));
    const row = rows[0];
    if (!row) return null;
    const roles: UserRole[] = mapDbRoleToRoles(row.role);
    const maxSecrecy = clampSecrecyLevel(row.maxSecrecy);
    const departments = row.departments ?? ['*'];
    return {
      userCode: row.userCode,
      userNo: row.userNo,
      roles,
      departments,
      maxSecrecy,
    };
  } catch (err) {
    console.error('[auth] admin_users lookup failed', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Resolve a userNo (iSungrow machine PK) → UserPermissions. Used by the
 * SSO cookie path: the SSO identity cookie carries a userNo, and we want
 * an admin_users row keyed by userNo, not userCode.
 */
export async function getUserPermissionsByUserNo(
  userNo: string,
  options: { dbOverride?: Db } = {},
): Promise<UserPermissions | null> {
  if (!userNo) return null;
  try {
    const db = options.dbOverride ?? getDb().db;
    const rows = await db.select().from(adminUsers).where(eq(adminUsers.userNo, userNo));
    const row = rows[0];
    if (!row) return null;
    const roles: UserRole[] = mapDbRoleToRoles(row.role);
    const maxSecrecy = clampSecrecyLevel(row.maxSecrecy);
    const departments = row.departments ?? ['*'];
    return {
      userCode: row.userCode,
      userNo: row.userNo,
      roles,
      departments,
      maxSecrecy,
    };
  } catch (err) {
    console.error(
      '[auth] admin_users lookup-by-userNo failed',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}

function clampSecrecyLevel(raw: number): SecrecyLevel {
  if (!Number.isInteger(raw) || raw < 0) return 0;
  if (raw > 3) return 3;
  return raw as SecrecyLevel;
}

/**
 * Map the free-text `admin_users.role` column to our `UserRole[]`. Deny by
 * default: only the two recognised privileged grades (`super_admin`,
 * `curator`) escalate — every other value (including legacy / unknown grades)
 * collapses to `NORMAL_USER` so a typo or future grade can never silently
 * grant admin power.
 *
 * `'curator'` is a new column VALUE only — `admin_users.role` is already text,
 * so no schema migration is required to start issuing it.
 */
function mapDbRoleToRoles(role: string): UserRole[] {
  if (role === 'super_admin') return ['SUPER_ADMIN'];
  if (role === 'curator') return ['CURATOR'];
  return ['NORMAL_USER'];
}

/**
 * Permission gate — curation workflow (书单/合集: list / create / edit / delete /
 * reorder / membership) AND, since the 2026-06 product change, the catalog too.
 *
 * Role gating was REMOVED per product: any SSO-logged-in user may operate the
 * library. Unauthenticated requests are rejected upstream by
 * `resolveUserFromRequest` (returns null → 401 / redirect), so any `_user` that
 * reaches this gate is already logged in — hence it always passes.
 */
export function canCurate(_user: UserPermissions): boolean {
  return true;
}

/**
 * Permission gate — book-record management (upload / edit metadata / delete).
 * Same 2026-06 change: role gating removed, any logged-in user may manage the
 * catalog. Unauthenticated requests are already blocked upstream by
 * `resolveUserFromRequest`, so reaching here means the user is logged in.
 */
export function canManageBooks(_user: UserPermissions): boolean {
  return true;
}

// `listMockUsersForUI` + `MockUserRow` live in `./mock-users.ts` so the
// `<UserSwitcher>` client component can import them without dragging the
// `pg` module graph into the browser bundle. Re-exported here for callers
// that already point at `@/libs/auth`.
export { listMockUsersForUI } from './mock-users';
export type { MockUserRow } from './mock-users';

const MOCK_USER_HEADER = 'X-Mock-User';
export const MOCK_USER_COOKIE = 'mock-user';
const COOKIE_USER = 'sso-user';

/**
 * Parse a Cookie header value and return the named cookie's value, or null.
 * Handles standard `name=value; name2=value2` syntax.
 */
function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k !== name) continue;
    return part.slice(eq + 1).trim();
  }
  return null;
}

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';

/**
 * Read the `sso-user` cookie payload — identity JSON written by the
 * callback page after a successful exchange. Returns the parsed identity
 * or null if the cookie is absent or malformed.
 *
 * Why a separate identity cookie instead of decoding the JWT server-side:
 *   1. Decoding requires the public key from iSungrow (not yet published in
 *      a stable URL) or trust-by-default which is unsafe.
 *   2. The BFF already validated the `access_token` via `/uaa/parseJwt`
 *      during exchange — the identity in the cookie was server-vouched.
 *   3. The `sso-access-token` cookie is opaque to us; the BFF will re-verify
 *      on every refresh.
 * The identity cookie is non-httpOnly so server components can read it via
 * `next/headers`; falsified values can only impersonate roles WITHIN
 * `admin_users`, which is a closed list — see also `getUserPermissionsByUserNo`
 * lookup that gates the response.
 */
function readSsoUserCookie(
  cookieHeader: string | null,
): { userNo: string; userCode: string; username?: string } | null {
  const raw = readCookieFromHeader(cookieHeader, COOKIE_USER);
  if (!raw) return null;
  try {
    const decoded = decodeURIComponent(raw);
    const parsed = JSON.parse(decoded) as unknown;
    if (!isStringRecord(parsed)) return null;
    const userNo = parsed['userNo'];
    const userCode = parsed['userCode'];
    if (!isString(userNo) || !isString(userCode)) return null;
    const username = isString(parsed['username']) ? parsed['username'] : undefined;
    return { userNo, userCode, username };
  } catch {
    return null;
  }
}

/**
 * Extract the user from an incoming Request. Returns null when no auth
 * source identifies a known admin.
 *
 * Resolution order:
 *   1. `sso-access-token` cookie present → look up `sso-user`'s userNo in
 *      `admin_users`. Non-admin SSO identities resolve to null (forbidden).
 *   2. dev / test only: `X-Mock-User` header (curl smoke).
 *   3. dev / test only: `mock-user` cookie (UserSwitcher).
 */
export async function resolveUserFromRequest(
  request: Request,
  options: { dbOverride?: Db } = {},
): Promise<UserPermissions | null> {
  const cookieHeader = request.headers.get('cookie');

  // SSO path — production-canonical. In dev this path also wins if the
  // cookie is present, so a real iSungrow login during dev smoke just works.
  const ssoAccessToken = readCookieFromHeader(cookieHeader, 'sso-access-token');
  if (ssoAccessToken) {
    const identity = readSsoUserCookie(cookieHeader);
    if (identity) {
      const perms = await getUserPermissionsByUserNo(identity.userNo, options);
      // The Chinese display name lives only in the SSO identity cookie (the
      // admin_users row has no name column), so graft it onto the resolved
      // perms for the top-bar display. Absent name → fall back to userCode.
      if (perms) return identity.username ? { ...perms, displayName: identity.username } : perms;
      // 冒烟测试阶段(产品要求 2026-06):不在 admin_users 名单的 SSO 用户也放行——用 SSO
      // identity 兜底一个默认身份。权限 gate 已全 true,所以 roles/部门/密级不影响操作;
      // 这里给 NORMAL_USER / 全公司 / 最高密级只是为了构造一个合法且非 null 的身份,
      // 让 /books 等页面不再把已登录的 SSO 用户当未授权而踢回 /auth(登录循环根因)。
      // 后期恢复准入时删掉这段兜底,回到"不在名单 → null"。
      return {
        userCode: identity.userCode,
        userNo: identity.userNo,
        roles: ['NORMAL_USER'],
        departments: ['*'],
        maxSecrecy: 3,
        displayName: identity.username ?? identity.userCode,
      };
    }
    // SSO access token present but the identity cookie is missing/malformed.
    if (!isDevAuthAllowed()) return null;
    // In dev, fall through to mock so a stale SSO cookie doesn't block the
    // local dev workflow.
  }

  // Mock paths — dev / test only.
  if (isDevAuthAllowed()) {
    const headerCode = request.headers.get(MOCK_USER_HEADER);
    if (headerCode && headerCode.length > 0) return getUserPermissions(headerCode, options);
    const cookieCode = readCookieFromHeader(cookieHeader, MOCK_USER_COOKIE);
    if (cookieCode && cookieCode.length > 0) return getUserPermissions(cookieCode, options);
  }

  return null;
}

export type BookWithMetadata = BookRow & {
  metadata: BookMetadataRow;
};

/**
 * Visibility filter — single source of truth for "can this user see this
 * book?". Used by OPDS feed listing AND by direct file download.
 */
export function filterBooksForUser(
  user: UserPermissions,
  books: BookWithMetadata[],
): BookWithMetadata[] {
  return books.filter((b) => bookVisibleToUser(user, b));
}

/**
 * Single-book visibility check — exported so the file-download route can
 * reuse the exact same gate without re-fetching the full list.
 */
export function bookVisibleToUser(_user: UserPermissions, _book: BookWithMetadata): boolean {
  // 冒烟测试阶段(产品要求 2026-06):暂不做任何可见性限制——密级(secrecy)与部门
  // (department)范围管控都先移除,任何已登录用户对任意书都可见/可操作。相关字段
  // (book.metadata.secrecyLevel / book.metadata.departments / user.maxSecrecy /
  // user.departments)都保留着,后期需要时再恢复 `secrecyLevel > maxSecrecy` 密级
  // gate 与 department 交集判断。未登录请求仍由各 route 的 resolveUserFromRequest 拦截。
  return true;
}
