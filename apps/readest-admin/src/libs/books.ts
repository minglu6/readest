/**
 * Book CRUD primitives — pure DB operations, no HTTP, no S3.
 *
 * The API routes compose these with `storage.ts` and `auth.ts`. Pulling them
 * out keeps each piece testable in isolation and avoids leaking the Next.js
 * Request/Response types into business logic.
 */

import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client';
import { books, bookMetadata, type BookInsert, type BookMetadataInsert } from '../db/schema';
import type { BookWithMetadata } from './auth';

export type CreateBookInput = {
  hash: string;
  format: string;
  title: string;
  author?: string | null;
  fileKey: string;
  fileSize: number;
  coverKey?: string | null;
  /** When set (e.g. 'queued'), holds sync until OCR completes / bypass. */
  ocrStatus?: string | null;
  metadata: Omit<BookMetadataInsert, 'bookId'>;
};

export type CreateBookResult = {
  book: BookWithMetadata;
  created: boolean;
  /**
   * True when this call backfilled `coverKey` onto an existing (deduped) row
   * that previously had none. Lets the caller know it must still PUT the cover
   * object to MinIO even though `created` is false. Always false on a fresh
   * create (the cover is written as part of the normal create path).
   */
  coverBackfilled?: boolean;
};

/**
 * Idempotent upsert: if a book with the same hash already exists, return it
 * untouched. Otherwise insert both rows in a single transaction.
 *
 * Returns `{ created }` so the caller can decide whether to write the
 * uploaded file to S3 (skip on dedupe).
 *
 * Cover backfill (A2): when a dedupe hit's existing row has no `coverKey` but
 * this upload carries one, we patch the row + report `coverBackfilled: true`
 * so the caller PUTs the cover object. This keeps the hash-dedupe semantics
 * (same file → same row) while letting a later upload of the same book add a
 * cover the first upload lacked.
 */
export async function createBookIfNew(db: Db, input: CreateBookInput): Promise<CreateBookResult> {
  const existing = await findBookByHash(db, input.hash);
  if (existing) {
    if (input.coverKey && !existing.coverKey) {
      const patched = await setBookCoverKey(db, existing.id, input.coverKey);
      return { book: patched ?? existing, created: false, coverBackfilled: patched !== null };
    }
    return { book: existing, created: false };
  }

  return db.transaction(async (tx) => {
    const bookInsert: BookInsert = {
      hash: input.hash,
      format: input.format,
      title: input.title,
      author: input.author ?? null,
      fileKey: input.fileKey,
      fileSize: input.fileSize,
      coverKey: input.coverKey ?? null,
      ocrStatus: input.ocrStatus ?? null,
    };
    const [bookRow] = await tx.insert(books).values(bookInsert).returning();
    if (!bookRow) {
      throw new Error('Failed to insert book row');
    }
    const metaInsert: BookMetadataInsert = {
      bookId: bookRow.id,
      category: input.metadata.category ?? null,
      departments: input.metadata.departments ?? null,
      secrecyLevel: input.metadata.secrecyLevel ?? 0,
      requiredRoles: input.metadata.requiredRoles ?? null,
      description: input.metadata.description ?? null,
      publishedAt: input.metadata.publishedAt ?? null,
    };
    const [metaRow] = await tx.insert(bookMetadata).values(metaInsert).returning();
    if (!metaRow) {
      throw new Error('Failed to insert book_metadata row');
    }
    return { book: { ...bookRow, metadata: metaRow }, created: true };
  });
}

export async function findBookByHash(db: Db, hash: string): Promise<BookWithMetadata | null> {
  const rows = await db
    .select()
    .from(books)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
    .where(eq(books.hash, hash))
    .limit(1);
  const row = rows[0];
  if (!row || !row.book_metadata) return null;
  return { ...row.books, metadata: row.book_metadata };
}

export async function findBookById(db: Db, id: string): Promise<BookWithMetadata | null> {
  const rows = await db
    .select()
    .from(books)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
    .where(eq(books.id, id))
    .limit(1);
  const row = rows[0];
  if (!row || !row.book_metadata) return null;
  return { ...row.books, metadata: row.book_metadata };
}

/**
 * Batch-load books by id (with metadata). Returns only the rows that exist —
 * unknown / metadata-less ids are silently dropped, so the caller compares the
 * returned set against its requested set to detect missing ids.
 *
 * Used by the collection member-add route's CURATOR越权 guard: it loads every
 * `bookId` in one round-trip, then runs `bookVisibleToUser` on each so a
 * curator can never add a book outside their密级/部门 reach. Empty `ids` is a
 * no-op (returns `[]`).
 */
export async function findBooksByIds(db: Db, ids: string[]): Promise<BookWithMetadata[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select()
    .from(books)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
    .where(inArray(books.id, ids));
  return rows
    .filter(
      (r): r is { books: typeof r.books; book_metadata: NonNullable<typeof r.book_metadata> } =>
        r.book_metadata !== null,
    )
    .map((r) => ({ ...r.books, metadata: r.book_metadata }));
}

/**
 * Patch only `books.cover_key` for a single book. Used by the upload + cover
 * backfill paths (A2) — the cover is tied to the file, not the editable
 * business metadata, so it has its own narrow setter rather than going through
 * `updateBookMetadata`. Returns the refreshed row, or `null` if not found.
 */
export async function setBookCoverKey(
  db: Db,
  bookId: string,
  coverKey: string,
): Promise<BookWithMetadata | null> {
  const updated = await db
    .update(books)
    .set({ coverKey })
    .where(eq(books.id, bookId))
    .returning({ id: books.id });
  if (updated.length === 0) return null;
  return findBookById(db, bookId);
}

export async function listAllBooks(db: Db): Promise<BookWithMetadata[]> {
  const rows = await db
    .select()
    .from(books)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
    .orderBy(books.uploadedAt);
  return rows
    .filter(
      (r): r is { books: typeof r.books; book_metadata: NonNullable<typeof r.book_metadata> } =>
        r.book_metadata !== null,
    )
    .map((r) => ({ ...r.books, metadata: r.book_metadata }));
}

/**
 * Patch the editable fields on a book + book_metadata row pair.
 *
 * P1-3a edit form scope (matches the BookFormDrawer field list):
 *
 *   - `books.title` / `books.author`
 *   - `book_metadata.category`
 *   - `book_metadata.departments`
 *   - `book_metadata.secrecyLevel`
 *   - `book_metadata.description`
 *   - `book_metadata.requiredRoles`
 *
 * Returns the refreshed row pair, or `null` when the book does not exist.
 *
 * Out of scope for edit: `hash` / `format` / `fileKey` / `fileSize` / `coverKey`
 * / `uploadedAt` — those are tied to the underlying file and only mutate on
 * upload. The detail page renders them as read-only.
 */
export type UpdateBookInput = {
  title?: string;
  author?: string | null;
  category?: string | null;
  departments?: string[] | null;
  secrecyLevel?: 0 | 1 | 2 | 3;
  description?: string | null;
  requiredRoles?: string[] | null;
};

export async function updateBookMetadata(
  db: Db,
  bookId: string,
  patch: UpdateBookInput,
): Promise<BookWithMetadata | null> {
  return db.transaction(async (tx) => {
    // Update `books` for fields that live there (title, author).
    const bookFields: Partial<BookInsert> = {};
    if (patch.title !== undefined) bookFields.title = patch.title;
    if (patch.author !== undefined) bookFields.author = patch.author;
    if (Object.keys(bookFields).length > 0) {
      const result = await tx.update(books).set(bookFields).where(eq(books.id, bookId)).returning();
      if (result.length === 0) return null;
    }
    // Update `book_metadata` for everything else.
    const metaFields: Partial<BookMetadataInsert> = {};
    if (patch.category !== undefined) metaFields.category = patch.category;
    if (patch.departments !== undefined) metaFields.departments = patch.departments;
    if (patch.secrecyLevel !== undefined) metaFields.secrecyLevel = patch.secrecyLevel;
    if (patch.description !== undefined) metaFields.description = patch.description;
    if (patch.requiredRoles !== undefined) metaFields.requiredRoles = patch.requiredRoles;
    if (Object.keys(metaFields).length > 0) {
      await tx.update(bookMetadata).set(metaFields).where(eq(bookMetadata.bookId, bookId));
    }
    // Re-read the joined row so callers get a fresh `BookWithMetadata`.
    const rows = await tx
      .select()
      .from(books)
      .leftJoin(bookMetadata, eq(bookMetadata.bookId, books.id))
      .where(eq(books.id, bookId))
      .limit(1);
    const row = rows[0];
    if (!row || !row.book_metadata) return null;
    return { ...row.books, metadata: row.book_metadata };
  });
}

/**
 * Hard-delete a book row. The FK from `book_metadata.book_id → books.id`
 * uses `ON DELETE CASCADE` so the metadata row is removed in the same
 * statement; the `audit_log.book_id → books.id` FK uses `ON DELETE SET NULL`
 * so the historical audit row is preserved with `book_id = NULL` (the audit
 * row's `details` JSONB should hold a snapshot for recovery — see
 * `libs/audit.ts`).
 *
 * Returns `true` if a row was deleted, `false` if the id was not found.
 */
export async function deleteBook(db: Db, bookId: string): Promise<boolean> {
  const result = await db.delete(books).where(eq(books.id, bookId)).returning({ id: books.id });
  return result.length > 0;
}
