/**
 * Book-collection (书单 / 合集) CRUD primitives — pure DB operations, no HTTP,
 * no S3. Mirrors the shape + testability ethos of `libs/books.ts`: the API
 * routes compose these with `auth.ts` / `responses.ts`, so the business logic
 * never sees the Next.js Request/Response types.
 *
 * Epic B (B1+B2). Collections are a many-to-many overlay on `books`:
 *
 *   - `bookCollections`     — the list itself (name / description / isFeatured).
 *   - `bookCollectionItems` — the join rows. Composite PK keeps membership
 *     idempotent so a batch "add to collection" never duplicates a pairing.
 *
 * Cascade deletes live in the schema (collection delete -> items drop; book
 * delete -> membership drop), so these primitives never have to fan out
 * deletes by hand.
 */

import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { type BookCollectionRow, bookCollectionItems, bookCollections } from '../db/schema';

/** A collection row plus its current book count (for the list UI sidebar). */
export type CollectionWithCount = BookCollectionRow & {
  bookCount: number;
};

export type CreateCollectionInput = {
  name: string;
  description?: string | null;
  isFeatured?: boolean;
  ownerUserCode?: string | null;
};

export type UpdateCollectionInput = {
  name?: string;
  description?: string | null;
  isFeatured?: boolean;
};

/**
 * Insert a new collection. `name` is required + already trimmed by the caller;
 * the rest default to the schema defaults (description null, isFeatured false,
 * position 0). Returns the freshly-inserted row.
 */
export async function createCollection(
  db: Db,
  input: CreateCollectionInput,
): Promise<BookCollectionRow> {
  const [row] = await db
    .insert(bookCollections)
    .values({
      name: input.name,
      description: input.description ?? null,
      isFeatured: input.isFeatured ?? false,
      ownerUserCode: input.ownerUserCode ?? null,
    })
    .returning();
  if (!row) throw new Error('Failed to insert book_collections row');
  return row;
}

/**
 * List every collection with its current book count, ordered by `position`
 * then `createdAt` (stable, deterministic). The count is a correlated
 * sub-select so a collection with zero books still shows up (a LEFT JOIN +
 * GROUP BY would also work; the sub-select keeps the row shape flat).
 */
export async function listCollectionsWithCounts(db: Db): Promise<CollectionWithCount[]> {
  const rows = await db
    .select({
      id: bookCollections.id,
      name: bookCollections.name,
      description: bookCollections.description,
      isFeatured: bookCollections.isFeatured,
      coverKey: bookCollections.coverKey,
      ownerUserCode: bookCollections.ownerUserCode,
      position: bookCollections.position,
      createdAt: bookCollections.createdAt,
      updatedAt: bookCollections.updatedAt,
      bookCount: sql<number>`(
        SELECT COUNT(*)::int FROM ${bookCollectionItems}
        WHERE ${bookCollectionItems.collectionId} = ${bookCollections.id}
      )`,
    })
    .from(bookCollections)
    .orderBy(bookCollections.position, bookCollections.createdAt);
  return rows.map((r) => ({ ...r, bookCount: Number(r.bookCount) }));
}

export async function findCollectionById(db: Db, id: string): Promise<BookCollectionRow | null> {
  const rows = await db.select().from(bookCollections).where(eq(bookCollections.id, id)).limit(1);
  return rows[0] ?? null;
}

/**
 * Patch the editable fields on a collection (name / description / isFeatured)
 * and bump `updatedAt`. Returns the refreshed row, or `null` if the id does
 * not exist. A no-op patch (no keys supplied) still bumps `updatedAt`.
 */
export async function updateCollection(
  db: Db,
  id: string,
  patch: UpdateCollectionInput,
): Promise<BookCollectionRow | null> {
  const fields: Partial<typeof bookCollections.$inferInsert> = { updatedAt: new Date() };
  if (patch.name !== undefined) fields.name = patch.name;
  if (patch.description !== undefined) fields.description = patch.description;
  if (patch.isFeatured !== undefined) fields.isFeatured = patch.isFeatured;
  const updated = await db
    .update(bookCollections)
    .set(fields)
    .where(eq(bookCollections.id, id))
    .returning();
  return updated[0] ?? null;
}

/**
 * Hard-delete a collection. The `book_collection_items.collection_id` FK is
 * `ON DELETE CASCADE`, so the membership rows are removed in the same
 * statement (the books themselves are untouched). Returns `true` if a row was
 * deleted, `false` if the id was not found.
 */
export async function deleteCollection(db: Db, id: string): Promise<boolean> {
  const result = await db
    .delete(bookCollections)
    .where(eq(bookCollections.id, id))
    .returning({ id: bookCollections.id });
  return result.length > 0;
}

/**
 * Batch-add books to a collection. Idempotent: the composite PK lets us
 * `ON CONFLICT DO NOTHING` so re-adding an already-member book is a no-op.
 * Empty `bookIds` is a no-op (returns 0). Returns the number of rows actually
 * inserted (new memberships).
 */
export async function addBooksToCollection(
  db: Db,
  collectionId: string,
  bookIds: string[],
): Promise<number> {
  if (bookIds.length === 0) return 0;
  const values = bookIds.map((bookId) => ({ collectionId, bookId }));
  const inserted = await db
    .insert(bookCollectionItems)
    .values(values)
    .onConflictDoNothing()
    .returning({ bookId: bookCollectionItems.bookId });
  return inserted.length;
}

/**
 * Batch-remove books from a collection. Empty `bookIds` is a no-op (returns
 * 0). Returns the number of membership rows removed.
 */
export async function removeBooksFromCollection(
  db: Db,
  collectionId: string,
  bookIds: string[],
): Promise<number> {
  if (bookIds.length === 0) return 0;
  const removed = await db
    .delete(bookCollectionItems)
    .where(
      and(
        eq(bookCollectionItems.collectionId, collectionId),
        inArray(bookCollectionItems.bookId, bookIds),
      ),
    )
    .returning({ bookId: bookCollectionItems.bookId });
  return removed.length;
}

/**
 * Return the set of collection ids a given book belongs to. Used by the book
 * detail page + edit drawer to prefill the "所属书单" multi-select.
 */
export async function listCollectionIdsForBook(db: Db, bookId: string): Promise<string[]> {
  const rows = await db
    .select({ collectionId: bookCollectionItems.collectionId })
    .from(bookCollectionItems)
    .where(eq(bookCollectionItems.bookId, bookId));
  return rows.map((r) => r.collectionId);
}

/**
 * Return the set of book ids in a given collection. Used by the list page to
 * filter the right-hand table when a collection is selected in the sidebar.
 */
export async function listBookIdsInCollection(db: Db, collectionId: string): Promise<string[]> {
  const rows = await db
    .select({ bookId: bookCollectionItems.bookId })
    .from(bookCollectionItems)
    .where(eq(bookCollectionItems.collectionId, collectionId));
  return rows.map((r) => r.bookId);
}

/**
 * Return every `(bookId, collectionId)` membership pair. The list page uses
 * this once to build a `bookId -> collectionIds[]` map client-side so the
 * sidebar filter (全部 / 未分组 / per-collection) is pure in-browser state for
 * the current small-catalog iteration.
 */
export async function listAllCollectionMemberships(
  db: Db,
): Promise<Array<{ bookId: string; collectionId: string }>> {
  return db
    .select({
      bookId: bookCollectionItems.bookId,
      collectionId: bookCollectionItems.collectionId,
    })
    .from(bookCollectionItems);
}

/**
 * Replace a book's collection membership wholesale. Used by the edit route so
 * the "所属书单" multi-select acts as the source of truth: any collection not
 * in `nextCollectionIds` is removed, any new one is added. Runs in a
 * transaction so the membership is never observed half-applied.
 */
export async function setBookCollections(
  db: Db,
  bookId: string,
  nextCollectionIds: string[],
): Promise<void> {
  const desired = new Set(nextCollectionIds);
  await db.transaction(async (tx) => {
    const current = await tx
      .select({ collectionId: bookCollectionItems.collectionId })
      .from(bookCollectionItems)
      .where(eq(bookCollectionItems.bookId, bookId));
    const currentIds = new Set(current.map((r) => r.collectionId));

    const toAdd = [...desired].filter((id) => !currentIds.has(id));
    const toRemove = [...currentIds].filter((id) => !desired.has(id));

    if (toRemove.length > 0) {
      await tx
        .delete(bookCollectionItems)
        .where(
          and(
            eq(bookCollectionItems.bookId, bookId),
            inArray(bookCollectionItems.collectionId, toRemove),
          ),
        );
    }
    if (toAdd.length > 0) {
      await tx
        .insert(bookCollectionItems)
        .values(toAdd.map((collectionId) => ({ collectionId, bookId })))
        .onConflictDoNothing();
    }
  });
}
