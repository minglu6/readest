import { NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { bookVisibleToUser, canManageBooks, resolveUserFromRequest } from '@/libs/auth';
import { deleteBook, findBookById, updateBookMetadata } from '@/libs/books';
import { listCollectionIdsForBook, setBookCollections } from '@/libs/collections';
import { snapshotBook, writeAudit } from '@/libs/audit';
import { deleteObject } from '@/libs/storage';
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  unauthorizedResponse,
} from '@/libs/responses';
import {
  triggerCollectionChangeAsync,
  triggerDepartmentsChangeAsync,
  triggerSyncDeleteAsync,
  triggerSyncTickAsync,
} from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/**
 * `GET /api/admin/books/:id`
 *
 * Single-book lookup. Visibility filter applies to non-admins so this endpoint
 * is safe to expose to normal users (P2 client uses it for the detail view).
 */
export async function GET(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();

  const { id } = await ctx.params;
  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFoundResponse('book not found');

  if (!user.roles.includes('SUPER_ADMIN') && !bookVisibleToUser(user, book)) {
    return forbiddenResponse('book not visible to current user');
  }

  const collectionIds = await listCollectionIdsForBook(db, id);

  return NextResponse.json({
    id: book.id,
    hash: book.hash,
    title: book.title,
    author: book.author,
    format: book.format,
    fileSize: book.fileSize,
    uploadedAt: book.uploadedAt.toISOString(),
    metadata: book.metadata,
    collectionIds,
  });
}

/**
 * Coerce an `unknown` value to one of the SGTP secrecy levels (0..3). Returns
 * `null` on out-of-range / non-numeric input so the caller can 400.
 */
function coerceSecrecyLevel(raw: unknown): 0 | 1 | 2 | 3 | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 3) {
    return raw as 0 | 1 | 2 | 3;
  }
  if (typeof raw === 'string') {
    const n = Number(raw);
    if (Number.isInteger(n) && n >= 0 && n <= 3) return n as 0 | 1 | 2 | 3;
  }
  return null;
}

function coerceStringArrayOrNull(raw: unknown): string[] | null | undefined {
  // `undefined` means "field not present, leave as-is".
  // `null` means "caller is clearing the field".
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((v): v is string => typeof v === 'string')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return cleaned.length === 0 ? null : cleaned;
}

function coerceStringOrNull(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * `PUT /api/admin/books/:id`
 *
 * Update editable metadata on a book. Body is JSON with any subset of:
 *
 *   - `title` (non-empty string)
 *   - `author` (string | null)
 *   - `category` (string | null)
 *   - `departments` (string[] | null)
 *   - `secrecyLevel` (0..3)
 *   - `description` (string | null)
 *   - `requiredRoles` (string[] | null)
 *
 * Only `SUPER_ADMIN` may edit (`canManageBooks`) — a CURATOR cannot touch book
 * metadata (title/author/category/departments/secrecy/requiredRoles). Writes an
 * `update` row to `audit_log` with the diff for traceability.
 */
export async function PUT(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canManageBooks(user)) {
    return forbiddenResponse('Only SUPER_ADMIN may edit book metadata');
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return badRequestResponse('Expected JSON body');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const existing = await findBookById(db, id);
  if (!existing) return notFoundResponse('book not found');
  // P4 — capture old departments BEFORE the update so the diff in the
  // fire-and-forget trigger sees the actual change. Reading after the update
  // would always show `oldDepts === newDepts` and the propagation would
  // silently no-op.
  const oldDepartments = existing.metadata?.departments ?? null;

  const patch: Parameters<typeof updateBookMetadata>[2] = {};
  const changes: Record<string, unknown> = {};

  if (typeof body.title === 'string') {
    const trimmed = body.title.trim();
    if (trimmed.length === 0) return badRequestResponse('title must be non-empty');
    patch.title = trimmed;
    changes.title = trimmed;
  }
  const author = coerceStringOrNull(body.author);
  if (author !== undefined) {
    patch.author = author;
    changes.author = author;
  }
  const category = coerceStringOrNull(body.category);
  if (category !== undefined) {
    patch.category = category;
    changes.category = category;
  }
  const departments = coerceStringArrayOrNull(body.departments);
  if (departments !== undefined) {
    patch.departments = departments;
    changes.departments = departments;
  }
  if ('secrecyLevel' in body) {
    const sec = coerceSecrecyLevel(body.secrecyLevel);
    if (sec === null) return badRequestResponse('secrecyLevel must be an integer 0..3');
    patch.secrecyLevel = sec;
    changes.secrecyLevel = sec;
  }
  const description = coerceStringOrNull(body.description);
  if (description !== undefined) {
    patch.description = description;
    changes.description = description;
  }
  const requiredRoles = coerceStringArrayOrNull(body.requiredRoles);
  if (requiredRoles !== undefined) {
    patch.requiredRoles = requiredRoles;
    changes.requiredRoles = requiredRoles;
  }

  // Epic B — optional 书单 (collection) membership. `collectionIds` (when
  // present in the body) replaces the book's membership wholesale, so the edit
  // drawer's multi-select is the source of truth. Absent => leave membership
  // untouched. A bare collections edit (no metadata fields) is allowed.
  let nextCollectionIds: string[] | undefined;
  if ('collectionIds' in body) {
    const raw = body.collectionIds;
    if (!Array.isArray(raw) || !raw.every((v): v is string => typeof v === 'string')) {
      return badRequestResponse('collectionIds must be an array of strings');
    }
    nextCollectionIds = [...new Set(raw.map((s) => s.trim()).filter((s) => s.length > 0))];
  }

  if (Object.keys(patch).length === 0 && nextCollectionIds === undefined) {
    return badRequestResponse('No editable fields supplied');
  }

  // Confirm the book exists even when only collections change (the metadata
  // patch is the usual existence gate, but a collections-only edit skips it).
  const updated =
    Object.keys(patch).length > 0 ? await updateBookMetadata(db, id, patch) : existing;
  if (!updated) return notFoundResponse('book not found');

  if (nextCollectionIds !== undefined) {
    await setBookCollections(db, id, nextCollectionIds);
    changes.collectionIds = nextCollectionIds;
    triggerCollectionChangeAsync('membership', { bookIds: [id] });
  }

  // Audit is best-effort — log but do not fail the user's request.
  try {
    await writeAudit(db, {
      userNo: user.userNo,
      bookId: id,
      action: 'update',
      details: { kind: 'update', changes },
    });
  } catch (err) {
    console.error('Failed to write update audit row', err);
  }

  // P3 fan-out push trigger — fire-and-forget. The worker is idempotent so a
  // no-op edit (e.g. re-applying the same metadata) safely re-runs the
  // existing-pair skip logic without re-upserting Supabase rows.
  triggerSyncTickAsync(id);

  // P4 departments-change propagation. Only fire when the patch carries the
  // `departments` key — non-departments edits (title, secrecy, ...) don't
  // change visibility so the diff worker would no-op anyway, and skipping
  // it avoids an extra Supabase round-trip per non-departments PUT.
  //
  // Test for key presence rather than truthiness — an explicit `null` in
  // the patch means "clear departments" and still needs propagation
  // (removed users + zero new users).
  if ('departments' in patch) {
    triggerDepartmentsChangeAsync(id, oldDepartments, patch.departments ?? null);
  }

  return NextResponse.json({
    id: updated.id,
    hash: updated.hash,
    title: updated.title,
    author: updated.author,
    format: updated.format,
    fileSize: updated.fileSize,
    uploadedAt: updated.uploadedAt.toISOString(),
    metadata: updated.metadata,
  });
}

/**
 * `DELETE /api/admin/books/:id`
 *
 * Hard-delete a book row (FK cascade removes `book_metadata`; `audit_log`
 * row's FK is `ON DELETE SET NULL` so the audit trail survives). Writes a
 * `delete` row to `audit_log` BEFORE the DB delete so the snapshot has the
 * full pre-delete payload (PRD Q5 — hard-delete + audit snapshot).
 *
 * After the DB row is gone, best-effort delete the underlying MinIO object.
 * S3 errors do not fail the response (orphaned object cleanup is a follow-up
 * task; the user shouldn't be blocked from removing a catalog row).
 *
 * Only `SUPER_ADMIN` may delete (`canManageBooks`) — a CURATOR cannot remove
 * catalog rows.
 */
export async function DELETE(
  request: Request,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canManageBooks(user)) {
    return forbiddenResponse('Only SUPER_ADMIN may delete books');
  }

  const { id } = await ctx.params;
  const { db } = getDb();
  const existing = await findBookById(db, id);
  if (!existing) return notFoundResponse('book not found');
  // P4 — capture the hash BEFORE the row is hard-deleted. Once `deleteBook`
  // runs the admin row is gone; without the hash we can't tell Supabase
  // which rows to clear. Reading `existing.hash` after `deleteBook` would
  // still work in this closure, but pinning it here documents the
  // ordering requirement explicitly.
  const bookHash = existing.hash;

  // 1. Write the audit row first so we capture the snapshot. The FK is
  // ON DELETE SET NULL on `audit_log.book_id`, but writing the row up-front
  // with the live id makes the trail easier to read.
  try {
    await writeAudit(db, {
      userNo: user.userNo,
      bookId: id,
      action: 'delete',
      details: { kind: 'delete', snapshot: snapshotBook(existing) },
    });
  } catch (err) {
    console.error('Failed to write delete audit row', err);
  }

  // 2. Delete the row (cascade removes book_metadata).
  const removed = await deleteBook(db, id);
  if (!removed) return notFoundResponse('book not found');

  // 3. Best-effort MinIO cleanup. Failure is logged but not surfaced.
  try {
    await deleteObject(existing.fileKey);
    if (existing.coverKey) await deleteObject(existing.coverKey);
  } catch (err) {
    console.error('Failed to delete MinIO objects for book', { id, err });
  }

  // P4 — propagate the delete to Supabase as a SOFT delete (tombstone), so the
  // user-side `?since=` pull can deliver the deletion and readers drop the book
  // locally (a hard Supabase delete would leave no row for the incremental pull
  // to return, stranding stale copies on devices). Fire-and-forget so a Supabase
  // outage doesn't block the admin user's 200. Uses `bookHash` captured above.
  triggerSyncDeleteAsync(bookHash);

  return NextResponse.json({ deleted: true, id });
}
