import { describe, expect, it } from 'vitest';
import {
  canCurate,
  canManageBooks,
  filterBooksForUser,
  getUserPermissions,
  resolveUserFromRequest,
  type BookWithMetadata,
  type UserPermissions,
} from '../../libs/auth';

const baseBook = (
  id: string,
  secrecyLevel: 0 | 1 | 2 | 3,
  departments: string[] | null,
): BookWithMetadata => ({
  id,
  hash: `hash-${id}`,
  format: 'PDF',
  title: `Book ${id}`,
  author: null,
  fileKey: `books/raw/hash-${id}.pdf`,
  fileSize: 1,
  coverKey: null,
  uploadedAt: new Date(0),
  metadata: {
    bookId: id,
    category: null,
    departments,
    secrecyLevel,
    requiredRoles: null,
    description: null,
    publishedAt: null,
  },
});

describe('getUserPermissions', () => {
  it('returns SUPER_ADMIN for admin', async () => {
    const u = await getUserPermissions('admin');
    expect(u).not.toBeNull();
    expect(u?.roles).toContain('SUPER_ADMIN');
    expect(u?.maxSecrecy).toBe(3);
    expect(u?.departments).toEqual(['*']);
  });

  it('returns HR-scoped alice with maxSecrecy=1', async () => {
    const u = await getUserPermissions('alice');
    expect(u?.departments).toEqual(['HR']);
    expect(u?.maxSecrecy).toBe(1);
  });

  it('returns ENG-scoped bob with maxSecrecy=2', async () => {
    const u = await getUserPermissions('bob');
    expect(u?.departments).toEqual(['ENG']);
    expect(u?.maxSecrecy).toBe(2);
  });

  it('returns CURATOR for carol (ENG dept, maxSecrecy 1)', async () => {
    const u = await getUserPermissions('carol');
    expect(u).not.toBeNull();
    expect(u?.roles).toContain('CURATOR');
    expect(u?.roles).not.toContain('SUPER_ADMIN');
    expect(u?.departments).toEqual(['ENG']);
    expect(u?.maxSecrecy).toBe(1);
    expect(u?.userNo).toBe('mock-carol');
  });

  it('returns null for unknown user', async () => {
    const u = await getUserPermissions('mallory');
    expect(u).toBeNull();
  });
});

describe('canCurate / canManageBooks gate helpers', () => {
  const mk = (roles: UserPermissions['roles']): UserPermissions => ({
    userCode: 'u',
    userNo: 'mock-u',
    roles,
    departments: ['*'],
    maxSecrecy: 3,
  });

  it('canCurate: SUPER_ADMIN + CURATOR pass; NORMAL_USER fails', () => {
    expect(canCurate(mk(['SUPER_ADMIN']))).toBe(true);
    expect(canCurate(mk(['CURATOR']))).toBe(true);
    expect(canCurate(mk(['NORMAL_USER']))).toBe(false);
  });

  it('canManageBooks: only SUPER_ADMIN passes; CURATOR + NORMAL_USER fail', () => {
    expect(canManageBooks(mk(['SUPER_ADMIN']))).toBe(true);
    expect(canManageBooks(mk(['CURATOR']))).toBe(false);
    expect(canManageBooks(mk(['NORMAL_USER']))).toBe(false);
  });
});

describe('filterBooksForUser', () => {
  const admin: UserPermissions = {
    userCode: 'admin',
    userNo: 'mock-admin',
    roles: ['SUPER_ADMIN'],
    departments: ['*'],
    maxSecrecy: 3,
  };
  const alice: UserPermissions = {
    userCode: 'alice',
    userNo: 'mock-alice',
    roles: ['NORMAL_USER'],
    departments: ['HR'],
    maxSecrecy: 1,
  };
  const bob: UserPermissions = {
    userCode: 'bob',
    userNo: 'mock-bob',
    roles: ['NORMAL_USER'],
    departments: ['ENG'],
    maxSecrecy: 2,
  };

  it('SUPER_ADMIN sees everything', () => {
    const books = [
      baseBook('a', 0, ['HR']),
      baseBook('b', 1, ['ENG']),
      baseBook('c', 2, ['HR']),
      baseBook('d', 3, ['*']),
    ];
    expect(filterBooksForUser(admin, books).map((b) => b.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('blocks above-secrecy books even when department matches', () => {
    const books = [baseBook('hr2', 2, ['HR'])];
    expect(filterBooksForUser(alice, books)).toEqual([]);
  });

  it('blocks wrong-department books even when secrecy is allowed', () => {
    const books = [baseBook('eng1', 1, ['ENG'])];
    expect(filterBooksForUser(alice, books)).toEqual([]);
  });

  it('allows wildcard department books to everyone within secrecy', () => {
    const books = [baseBook('star1', 1, ['*']), baseBook('star2', 2, ['*'])];
    expect(filterBooksForUser(alice, books).map((b) => b.id)).toEqual(['star1']);
    expect(filterBooksForUser(bob, books).map((b) => b.id)).toEqual(['star1', 'star2']);
  });

  it('treats empty department list as public', () => {
    const books = [baseBook('p', 0, [])];
    expect(filterBooksForUser(alice, books).map((b) => b.id)).toEqual(['p']);
    expect(filterBooksForUser(bob, books).map((b) => b.id)).toEqual(['p']);
  });

  it('treats null department list as public', () => {
    const books = [baseBook('p', 0, null)];
    expect(filterBooksForUser(bob, books).map((b) => b.id)).toEqual(['p']);
  });

  it('matches the PRD 3-user acceptance scenario', () => {
    // 3 books at secrecy 0/1/2 in different depts.
    const books = [
      baseBook('hr-0', 0, ['HR']),
      baseBook('hr-1', 1, ['HR']),
      baseBook('eng-2', 2, ['ENG']),
    ];
    // admin: 3 books
    expect(filterBooksForUser(admin, books).length).toBe(3);
    // alice (HR, maxSecrecy=1): hr-0 + hr-1; eng-2 blocked by dept; nothing >1
    expect(filterBooksForUser(alice, books).map((b) => b.id)).toEqual(['hr-0', 'hr-1']);
    // bob (ENG, maxSecrecy=2): only eng-2 (HR dept blocks the others)
    expect(filterBooksForUser(bob, books).map((b) => b.id)).toEqual(['eng-2']);
  });
});

describe('resolveUserFromRequest', () => {
  const makeReq = (headers: Record<string, string>): Request =>
    new Request('http://localhost/test', { headers });

  it('returns null when X-Mock-User header is missing', async () => {
    const u = await resolveUserFromRequest(makeReq({}));
    expect(u).toBeNull();
  });

  it('returns null when X-Mock-User is empty', async () => {
    const u = await resolveUserFromRequest(makeReq({ 'X-Mock-User': '' }));
    expect(u).toBeNull();
  });

  it('returns null for an unknown user code', async () => {
    const u = await resolveUserFromRequest(makeReq({ 'X-Mock-User': 'mallory' }));
    expect(u).toBeNull();
  });

  it('returns admin permissions when header is admin', async () => {
    const u = await resolveUserFromRequest(makeReq({ 'X-Mock-User': 'admin' }));
    expect(u?.userCode).toBe('admin');
    expect(u?.roles).toContain('SUPER_ADMIN');
  });

  it('is case-sensitive on the user code', async () => {
    // 'Admin' (capitalized) shouldn't match 'admin'.
    const u = await resolveUserFromRequest(makeReq({ 'X-Mock-User': 'Admin' }));
    expect(u).toBeNull();
  });

  it('falls back to the mock-user cookie when the header is absent', async () => {
    // The browser-based admin UI writes a `mock-user` cookie; curl smoke uses
    // the header. Both must yield the same UserPermissions record.
    const u = await resolveUserFromRequest(makeReq({ cookie: 'mock-user=alice' }));
    expect(u?.userCode).toBe('alice');
    expect(u?.departments).toEqual(['HR']);
  });

  it('parses the mock-user cookie among other cookies', async () => {
    const u = await resolveUserFromRequest(
      makeReq({ cookie: 'foo=bar; mock-user=bob; theme=dark' }),
    );
    expect(u?.userCode).toBe('bob');
  });

  it('prefers the header over the cookie when both are present', async () => {
    const u = await resolveUserFromRequest(
      makeReq({ 'X-Mock-User': 'admin', cookie: 'mock-user=alice' }),
    );
    expect(u?.userCode).toBe('admin');
  });

  it('returns null when the cookie value names an unknown user', async () => {
    const u = await resolveUserFromRequest(makeReq({ cookie: 'mock-user=mallory' }));
    expect(u).toBeNull();
  });

  it('returns null when only an unrelated cookie is set', async () => {
    const u = await resolveUserFromRequest(makeReq({ cookie: 'theme=dark' }));
    expect(u).toBeNull();
  });
});
