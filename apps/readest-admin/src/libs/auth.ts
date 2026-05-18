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

const MOCK_USER_HEADER = 'X-Mock-User';

/**
 * Extract the user from an incoming Request. Returns null when the auth
 * header is missing or names an unknown user; callers should respond 401.
 *
 * Localized here so the P1 SSO swap touches one place.
 */
export async function resolveUserFromRequest(request: Request): Promise<UserPermissions | null> {
  const userCode = request.headers.get(MOCK_USER_HEADER);
  if (!userCode) return null;
  return getUserPermissions(userCode);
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
