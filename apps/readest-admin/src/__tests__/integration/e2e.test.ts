/**
 * End-to-end integration test.
 *
 * **Skipped by default** unless the env contains a live test DATABASE_URL.
 *
 * To run locally:
 *   docker compose -f infra/admin/docker-compose.yml up -d
 *   pnpm --filter @readest/readest-admin db:migrate
 *   E2E_DATABASE_URL=postgres://readest_admin:readest_admin@localhost:5433/readest_admin \
 *     pnpm --filter @readest/readest-admin test:run -- src/__tests__/integration
 *
 * The test uses the same shape the route handlers do (createBookIfNew →
 * findBookById → listAllBooks → filterBooksForUser → serializeOPDSFeed) but
 * does *not* boot a Next.js HTTP server — that's covered by the curl-based
 * smoke flow in `scripts/e2e.sh`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDbFromUrl, type Db } from '../../db/client';
import { books, bookMetadata, conversionJobs, auditLog } from '../../db/schema';
import { filterBooksForUser, getUserPermissions } from '../../libs/auth';
import { createBookIfNew, findBookByHash, findBookById, listAllBooks } from '../../libs/books';
import { serializeOPDSFeed, mediaTypeForFormat } from '../../libs/opds';

const url = process.env['E2E_DATABASE_URL'];
const describeIfDb = url ? describe : describe.skip;

describeIfDb('e2e (requires DATABASE_URL)', () => {
  let conn: { db: Db; close: () => Promise<void> };

  beforeAll(async () => {
    conn = createDbFromUrl(url!);
    // Best-effort clean slate (FK cascade handles the rest).
    await conn.db.delete(conversionJobs);
    await conn.db.delete(auditLog);
    await conn.db.delete(bookMetadata);
    await conn.db.delete(books);
  });

  afterAll(async () => {
    if (conn) await conn.close();
  });

  it('dedupes by hash on second insert', async () => {
    const first = await createBookIfNew(conn.db, {
      hash: 'e2e-hash-1',
      format: 'PDF',
      title: 'Dedupe Test',
      author: null,
      fileKey: 'books/raw/e2e-hash-1.pdf',
      fileSize: 100,
      metadata: { secrecyLevel: 0, departments: ['*'] },
    });
    expect(first.created).toBe(true);

    const second = await createBookIfNew(conn.db, {
      hash: 'e2e-hash-1',
      format: 'PDF',
      title: 'Dedupe Test (renamed)',
      author: 'someone',
      fileKey: 'books/raw/should-not-be-used.pdf',
      fileSize: 999,
      metadata: { secrecyLevel: 1, departments: ['HR'] },
    });
    expect(second.created).toBe(false);
    expect(second.book.id).toBe(first.book.id);
    expect(second.book.title).toBe('Dedupe Test');
    expect(second.book.fileSize).toBe(100);
  });

  it('filters feed per user according to PRD acceptance scenario', async () => {
    // Clean & seed 3 books per the AC scenario.
    await conn.db.delete(bookMetadata);
    await conn.db.delete(books);

    await createBookIfNew(conn.db, {
      hash: 'ac-hr-0',
      format: 'PDF',
      title: 'HR Welcome',
      fileKey: 'books/raw/ac-hr-0.pdf',
      fileSize: 1,
      metadata: { secrecyLevel: 0, departments: ['HR'] },
    });
    await createBookIfNew(conn.db, {
      hash: 'ac-hr-1',
      format: 'PDF',
      title: 'HR Policies',
      fileKey: 'books/raw/ac-hr-1.pdf',
      fileSize: 1,
      metadata: { secrecyLevel: 1, departments: ['HR'] },
    });
    await createBookIfNew(conn.db, {
      hash: 'ac-eng-2',
      format: 'PDF',
      title: 'Eng Roadmap',
      fileKey: 'books/raw/ac-eng-2.pdf',
      fileSize: 1,
      metadata: { secrecyLevel: 2, departments: ['ENG'] },
    });

    const all = await listAllBooks(conn.db);
    expect(all.length).toBe(3);

    const admin = (await getUserPermissions('admin'))!;
    const alice = (await getUserPermissions('alice'))!;
    const bob = (await getUserPermissions('bob'))!;

    expect(filterBooksForUser(admin, all).length).toBe(3);
    const aliceTitles = filterBooksForUser(alice, all)
      .map((b) => b.title)
      .sort();
    expect(aliceTitles).toEqual(['HR Policies', 'HR Welcome']);
    const bobTitles = filterBooksForUser(bob, all)
      .map((b) => b.title)
      .sort();
    expect(bobTitles).toEqual(['Eng Roadmap']);
  });

  it('serializes a feed for alice with only her visible books', async () => {
    const all = await listAllBooks(conn.db);
    const alice = (await getUserPermissions('alice'))!;
    const visible = filterBooksForUser(alice, all);
    const feed = serializeOPDSFeed({
      title: 'Sungrow Library',
      selfHref: '/opds/v1/feed',
      modified: new Date('2026-05-18T00:00:00Z'),
      acquisitionFor: (b) => ({
        href: `/opds/v1/books/${b.id}/file`,
        type: mediaTypeForFormat(b.format),
      }),
      books: visible,
    });
    expect(feed.publications.length).toBe(2);
    for (const pub of feed.publications) {
      expect(pub.links[0]!.type).toBe('application/pdf');
    }
  });

  it('empty visible-set produces publications: [] (not undefined)', async () => {
    const all = await listAllBooks(conn.db);
    const mallory = (await getUserPermissions('mallory')) ?? {
      userCode: 'noone',
      userNo: 'mock-noone',
      roles: [],
      departments: [],
      maxSecrecy: 0 as const,
    };
    const visible = filterBooksForUser(
      mallory,
      all.filter(
        (b) => b.metadata.secrecyLevel > 0 || !(b.metadata.departments ?? []).includes('*'),
      ),
    );
    expect(visible).toEqual([]);
    const feed = serializeOPDSFeed({
      title: 't',
      selfHref: '/opds/v1/feed',
      modified: new Date(),
      acquisitionFor: (b) => ({ href: `/x/${b.id}`, type: 'application/pdf' }),
      books: visible,
    });
    expect(feed.publications).toEqual([]);
  });

  it('findBookByHash & findBookById return null for missing rows', async () => {
    expect(await findBookByHash(conn.db, 'no-such-hash')).toBeNull();
    expect(await findBookById(conn.db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('books -> bookMetadata FK cascade deletes metadata on book delete', async () => {
    const { book } = await createBookIfNew(conn.db, {
      hash: 'cascade-1',
      format: 'PDF',
      title: 'Cascade Probe',
      fileKey: 'books/raw/cascade-1.pdf',
      fileSize: 1,
      metadata: { secrecyLevel: 0 },
    });
    await conn.db.delete(books).where(eq(books.id, book.id));
    const meta = await conn.db.select().from(bookMetadata).where(eq(bookMetadata.bookId, book.id));
    expect(meta).toEqual([]);
  });
});
