/**
 * `GET /books` — Admin books list page (SGTP §8 + §11).
 *
 * This is the first **real business page** of `apps/readest-admin`. The
 * page follows the SGTP standard 4-zone table layout:
 *
 *   1. Filter zone — title search Input + Reset
 *   2. Action zone — Add / Import / Export (placeholders for P1-x)
 *   3. Table zone — SGTP §8 table with `<SecrecyBadge>` + per-row action icons
 *   4. Pagination zone — right-bottom, default page size 10
 *
 * Architecture (Q-decisions from `prd.md`):
 *
 * - Q1=B: 4 zones rendered, placeholders for "advanced filter / import /
 *   export / add" sit there disabled so the layout doesn't shift when P1-x
 *   wires them up.
 * - Q2=C: download is a real anchor to the OPDS acquisition endpoint;
 *   detail link points at `/books/[id]` (occupied by the placeholder page
 *   in the same task).
 * - Q3=A: front-end pagination — admin user count + book count make a full
 *   fetch trivial for now. When the library crosses ~1k books we'll move to
 *   server pagination as an independent task.
 * - Q4=A: front-end title fuzzy search (case-insensitive).
 *
 * Auth model: the SGTP admin shell currently uses the mock `X-Mock-User`
 * header. Server Components read the header via `next/headers` and resolve
 * the user with the same `resolveUserFromRequest` helper the API routes
 * use — keeping a single source of truth for auth.
 */
import { headers } from 'next/headers';
import { getDb } from '@/db/client';
import {
  canCurate,
  canManageBooks,
  filterBooksForUser,
  resolveUserFromRequest,
  type BookWithMetadata,
} from '@/libs/auth';
import { listAllBooks } from '@/libs/books';
import { listAllCollectionMemberships, listCollectionsWithCounts } from '@/libs/collections';
import { getBookCoverUrl } from '@/libs/storage';
import BooksListClient from './BooksListClient';

export const runtime = 'nodejs';

/** Build a `Request` that carries the inbound headers — lets us reuse the
 * mock auth path without leaking the header contract into the page. */
async function buildRequestFromIncoming(): Promise<Request> {
  const h = await headers();
  // Construct an absolute URL — the value is irrelevant because
  // `resolveUserFromRequest` only inspects the headers, but `new Request`
  // requires a syntactically valid URL.
  return new Request('http://localhost/books', { headers: h });
}

export default async function BooksPage() {
  const request = await buildRequestFromIncoming();
  const user = await resolveUserFromRequest(request);

  if (!user) {
    return (
      <main className='p-page-x'>
        <div className='bg-surface p-card rounded-lg'>
          <h1 className='text-heading-2 text-text-primary mb-section'>未登录</h1>
          <p className='text-body text-text-primary'>
            请在请求头加上 <code>X-Mock-User</code>（例如 admin）。
          </p>
        </div>
      </main>
    );
  }

  // CURATOR + SUPER_ADMIN may view this page (策展运营位). NORMAL_USER is blocked
  // here — the OPDS feed is their read surface.
  if (!canCurate(user)) {
    return (
      <main className='p-page-x'>
        <div className='bg-surface p-card rounded-lg'>
          <h1 className='text-heading-2 text-text-primary mb-section'>权限不足</h1>
          <p className='text-body text-text-primary'>仅超级管理员或策展可以查看书目列表。</p>
        </div>
      </main>
    );
  }

  // Role-capability flag for the client shell. We deliberately ship only this
  // boolean (not the whole `user`) so the browser bundle learns the minimum:
  // whether to render the book-write actions (新增/编辑/删除书) that the API gates
  // SUPER_ADMIN-only. A CURATOR gets `false` → those buttons never render, so
  // they can't click into a guaranteed 403. This is the UI tier of a
  // defence-in-depth gate; the API stays the fail-closed source of truth.
  const userCanManageBooks = canManageBooks(user);

  const { db } = getDb();
  const [allBooksRaw, collectionsWithCounts, memberships] = await Promise.all([
    listAllBooks(db),
    listCollectionsWithCounts(db),
    listAllCollectionMemberships(db),
  ]);

  // SUPER_ADMIN sees the raw catalog; a CURATOR is visibility-filtered so the
  // SSR payload never ships books outside their密级/部门 reach (parity with the
  // GET /api/admin/books gate — never leak via SSR what the API hides).
  const allBooks = user.roles.includes('SUPER_ADMIN')
    ? allBooksRaw
    : filterBooksForUser(user, allBooksRaw);

  // Build a bookId -> collectionIds[] map so the client can filter without an
  // extra round-trip (matches the existing front-end-filter decision for the
  // small-catalog iteration).
  const collectionIdsByBook: Record<string, string[]> = {};
  for (const { bookId, collectionId } of memberships) {
    (collectionIdsByBook[bookId] ??= []).push(collectionId);
  }

  const initialCollections: SerializedCollection[] = collectionsWithCounts.map((c) => ({
    id: c.id,
    name: c.name,
    description: c.description,
    isFeatured: c.isFeatured,
    bookCount: c.bookCount,
  }));

  // Presign each book's cover (5-min TTL default) so the card grid can render
  // a real `<img>` straight from MinIO without a per-card round-trip. A failed
  // presign (missing key, expired credentials) degrades to the placeholder
  // rather than crashing the whole page render.
  const coverUrls = await Promise.all(
    allBooks.map((b) => getBookCoverUrl(b.coverKey).catch(() => null)),
  );

  // Serialize Date → string so the client component can render without
  // re-hydration issues. The shape mirrors the GET /api/admin/books body.
  const initialBooks: SerializedBook[] = allBooks.map((b, i) => ({
    id: b.id,
    hash: b.hash,
    title: b.title,
    author: b.author,
    format: b.format,
    fileSize: b.fileSize,
    fileKey: b.fileKey,
    coverKey: b.coverKey,
    coverUrl: coverUrls[i] ?? null,
    uploadedAt: b.uploadedAt.toISOString(),
    metadata: {
      bookId: b.metadata.bookId,
      category: b.metadata.category,
      departments: b.metadata.departments,
      secrecyLevel: b.metadata.secrecyLevel,
      requiredRoles: b.metadata.requiredRoles,
      description: b.metadata.description,
      publishedAt: b.metadata.publishedAt ? b.metadata.publishedAt.toISOString() : null,
    },
  }));

  return (
    <BooksListClient
      initialBooks={initialBooks}
      initialCollections={initialCollections}
      collectionIdsByBook={collectionIdsByBook}
      canManageBooks={userCanManageBooks}
    />
  );
}

/** Wire-format mirror of `BookWithMetadata` with dates as ISO strings. */
export type SerializedBook = Omit<BookWithMetadata, 'uploadedAt' | 'metadata'> & {
  uploadedAt: string;
  /**
   * Presigned MinIO GET URL for the book cover, or `null` when the book has no
   * cover (or the presign failed). Lets the card grid render the real cover
   * without a per-card fetch. Short-lived — minted fresh on each page load.
   */
  coverUrl?: string | null;
  metadata: Omit<BookWithMetadata['metadata'], 'publishedAt'> & {
    publishedAt: string | null;
  };
};

/** Wire-format collection summary for the list-page sidebar. */
export type SerializedCollection = {
  id: string;
  name: string;
  description: string | null;
  isFeatured: boolean;
  bookCount: number;
};
