/**
 * Book CRUD primitives — pure DB operations, no HTTP, no S3.
 *
 * The API routes compose these with `storage.ts` and `auth.ts`. Pulling them
 * out keeps each piece testable in isolation and avoids leaking the Next.js
 * Request/Response types into business logic.
 */

import { eq } from 'drizzle-orm';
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
  metadata: Omit<BookMetadataInsert, 'bookId'>;
};

export type CreateBookResult = {
  book: BookWithMetadata;
  created: boolean;
};

/**
 * Idempotent upsert: if a book with the same hash already exists, return it
 * untouched. Otherwise insert both rows in a single transaction.
 *
 * Returns `{ created }` so the caller can decide whether to write the
 * uploaded file to S3 (skip on dedupe).
 */
export async function createBookIfNew(db: Db, input: CreateBookInput): Promise<CreateBookResult> {
  const existing = await findBookByHash(db, input.hash);
  if (existing) return { book: existing, created: false };

  return db.transaction(async (tx) => {
    const bookInsert: BookInsert = {
      hash: input.hash,
      format: input.format,
      title: input.title,
      author: input.author ?? null,
      fileKey: input.fileKey,
      fileSize: input.fileSize,
      coverKey: input.coverKey ?? null,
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
