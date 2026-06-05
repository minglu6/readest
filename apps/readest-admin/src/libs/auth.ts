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
 * Permission gate — may this user run the策展 (curation) workflow? That is the
 * full书单/合集 surface: list / create / edit (incl. isFeatured精选) / delete /
 * reorder (position) / membership add+remove. SUPER_ADMIN keeps everything;
 * CURATOR is the dedicated运营 grade.
 *
 * Single source of truth so every collections route shares one口径 — never
 * inline `roles.includes(...)` in a handler.
 */
export function canCurate(user: UserPermissions): boolean {
  return user.roles.includes('SUPER_ADMIN') || user.roles.includes('CURATOR');
}

/**
 * Permission gate — may this user manage书目 (book records)? That is the
 * content-entry surface: upload, edit metadata (title/author/category/
 * departments/secrecy/requiredRoles), delete. Intentionally SUPER_ADMIN-ONLY:
 * a CURATOR runs运营位 but must never touch the catalog itself, so this gate is
 * deliberately stricter than `canCurate`.
 */
export function canManageBooks(user: UserPermissions): boolean {
  return user.roles.includes('SUPER_ADMIN');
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
    }
    // SSO cookie present but the user is not in admin_users — treat as no
    // admin auth (the SSO user successfully logged in but isn't authorised
    // for the admin console). Production stops here.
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
export function bookVisibleToUser(user: UserPermissions, book: BookWithMetadata): boolean {
  if (book.metadata.secrecyLevel > user.maxSecrecy) return false;

  const allowedDepts = book.metadata.departments ?? [];
  if (allowedDepts.length === 0) return true; // unrestricted == public
  if (allowedDepts.includes('*')) return true;
  if (user.departments.includes('*')) return true;
  return user.departments.some((d) => allowedDepts.includes(d));
}
