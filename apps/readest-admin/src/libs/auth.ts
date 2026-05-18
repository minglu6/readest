/**
 * Mock auth + visibility filter for P0-2.
 *
 * IMPORTANT (P0→P1 contract): `getUserPermissions` is the **only** function
 * that needs to change when iSungrow SSO ships in P1. Every other module
 * (routes, OPDS, audit) imports the user object through this file and is
 * agnostic to where it came from.
 *
 * - All readers MUST import from this module — never read `MOCK_USERS`
 *   directly, never re-implement the filter logic at the call site.
 * - The header contract (`X-Mock-User`) is also localized here so the same
 *   swap can replace it with a JWT/cookie/SSO check without touching routes.
 */

import type { BookMetadataRow, BookRow } from '../db/schema';
import type { SecrecyLevel } from './business';

export type UserRole = 'SUPER_ADMIN' | 'NORMAL_USER';
// `SecrecyLevel` is sourced from `./business` so the enum value-set
// (`SECRECY_LEVELS`) and the type stay in lockstep. Re-export to preserve
// the historical `auth.ts` surface for callers that imported it from here.
export type { SecrecyLevel };

export type UserPermissions = {
  userCode: string;
  roles: UserRole[];
  /** ['*'] = company-wide */
  departments: string[];
  maxSecrecy: SecrecyLevel;
};

/**
 * Mock user table for P0-2 only. P1 replaces `getUserPermissions` with an SSO
 * lookup; this constant disappears with it.
 */
const MOCK_USERS: Record<string, UserPermissions> = {
  admin: {
    userCode: 'admin',
    roles: ['SUPER_ADMIN'],
    departments: ['*'],
    maxSecrecy: 3,
  },
  alice: {
    userCode: 'alice',
    roles: ['NORMAL_USER'],
    departments: ['HR'],
    maxSecrecy: 1,
  },
  bob: {
    userCode: 'bob',
    roles: ['NORMAL_USER'],
    departments: ['ENG'],
    maxSecrecy: 2,
  },
};

/**
 * Resolve a user code (e.g. iSungrow `userCode`) to its permission record.
 * Returns null when the user is unknown — callers should reject with 401.
 *
 * In P1 this becomes an SSO call. **Nothing else in the codebase changes.**
 */
export async function getUserPermissions(userCode: string): Promise<UserPermissions | null> {
  if (!userCode) return null;
  return MOCK_USERS[userCode] ?? null;
}

/**
 * UI-facing snapshot of the mock user roster. The Admin top-bar dropdown
 * (`<UserSwitcher />`) consumes this so the roster lives in **one** place —
 * adding a fourth mock user means editing `MOCK_USERS` here and the dropdown
 * picks it up automatically.
 *
 * Returns `{ userCode, primaryDepartment, maxSecrecy }` per row — the
 * `primaryDepartment` is the first non-wildcard department, or `'*'` for
 * company-wide users. Localized labels (`人力资源`, `公开`, etc.) are NOT
 * baked in here — that's the UI layer's job via `getDepartmentLabel` /
 * `getSecrecyLabel` from `libs/business.ts`.
 *
 * P1 SSO: this disappears alongside `MOCK_USERS`. The dropdown either
 * disappears (real auth) or pivots to "switch identity" devtool that
 * sources its list from the SSO directory.
 */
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

const MOCK_USER_HEADER = 'X-Mock-User';
export const MOCK_USER_COOKIE = 'mock-user';

/**
 * Parse a Cookie header value and return the named cookie's value, or null.
 * Handles standard `name=value; name2=value2` syntax — no decoding needed
 * because our cookie values are plain ASCII user codes.
 */
function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  // Split on `;` then trim — RFC 6265 allows OWS around the separator.
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    if (k !== name) continue;
    return part.slice(eq + 1).trim();
  }
  return null;
}

/**
 * Extract the user from an incoming Request. Returns null when the auth
 * source is missing or names an unknown user; callers should respond 401.
 *
 * Resolution order (P1-3a):
 *
 *   1. `X-Mock-User` header — used by API smoke / e2e clients (curl).
 *   2. `mock-user` cookie — used by the in-browser UI (`UserSwitcher`).
 *
 * Localized here so the P1 SSO swap touches one place.
 */
export async function resolveUserFromRequest(request: Request): Promise<UserPermissions | null> {
  const headerCode = request.headers.get(MOCK_USER_HEADER);
  if (headerCode && headerCode.length > 0) return getUserPermissions(headerCode);
  const cookieCode = readCookieFromHeader(request.headers.get('cookie'), MOCK_USER_COOKIE);
  if (cookieCode && cookieCode.length > 0) return getUserPermissions(cookieCode);
  return null;
}

export type BookWithMetadata = BookRow & {
  metadata: BookMetadataRow;
};

/**
 * Visibility filter — single source of truth for "can this user see this
 * book?". Used by OPDS feed listing AND by direct file download.
 *
 * Rules:
 *   1. `secrecy_level > user.maxSecrecy` → blocked.
 *   2. If the book has no `departments` constraint (null/empty) → public,
 *      visible to everyone within secrecy.
 *   3. If either side declares `'*'` → match.
 *   4. Otherwise → at least one user department must appear in the book's
 *      `departments` list.
 *
 * Per PRD, this function MUST NOT change when P1 ships — only the user
 * source (`getUserPermissions`) does.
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
