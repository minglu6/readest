/**
 * Audit log writer — single source of truth for `audit_log` row inserts.
 *
 * The `audit_log` table was created in P0-2 but had no business code. P1-3a
 * starts wiring it up for the three admin mutations the new BookFormDrawer
 * exercises: `upload`, `update`, `delete`. The `view` / `download` rows are
 * not yet written (deferred — they only make sense once we have a viewer UI
 * for the audit trail, which is itself out of scope per the PRD).
 *
 * Design notes:
 *
 * - We accept an explicit `Db` (or `Drizzle` transaction handle) so callers
 *   can either issue the audit write standalone or compose it into the same
 *   transaction as the mutation. For P1-3a the API routes issue the audit
 *   row after the mutation completes — failure to write audit MUST NOT roll
 *   back the user's action (it's a log, not the source of truth).
 * - The `details` JSONB column is free-form per the schema. For each action
 *   we pin down a documented shape in `AuditDetails` below; this keeps the
 *   audit consumers (future UI / scripts) decoupled from the call sites.
 * - For `delete`, the caller is expected to fill `details.snapshot` with the
 *   full `BookWithMetadata` so admins can manually recover via SQL if needed
 *   (PRD Q5 decision: hard-delete + audit snapshot).
 */

import { auditLog } from '../db/schema';
import type { Db } from '../db/client';
import type { BookWithMetadata } from './auth';

/** Action types tracked by the audit log. Mirrors the comment on `audit_log.action`. */
export type AuditAction = 'view' | 'download' | 'upload' | 'update' | 'delete';

/**
 * Per-action `details` JSONB shape. Keep these intentionally narrow so the
 * audit viewer (when it lands) can render them without runtime guards.
 */
export type AuditDetails =
  | { kind: 'upload'; title: string; hash: string; format: string; fileSize: number }
  | { kind: 'update'; changes: Record<string, unknown> }
  // Snapshot is the pre-delete `BookWithMetadata` so a sysadmin can hand-restore
  // from SQL if needed (PRD Q5).
  | { kind: 'delete'; snapshot: SerializedBookSnapshot }
  | { kind: 'view'; ip?: string | null }
  | { kind: 'download'; ip?: string | null };

/**
 * Wire-friendly snapshot for the delete audit row. Dates are ISO strings so
 * the JSONB round-trip is lossless (Date → ISO → Date works in JS; JSONB
 * would otherwise serialize as an opaque object).
 */
export type SerializedBookSnapshot = {
  id: string;
  hash: string;
  format: string;
  title: string;
  author: string | null;
  fileKey: string;
  fileSize: number;
  coverKey: string | null;
  uploadedAt: string;
  metadata: {
    bookId: string;
    category: string | null;
    departments: string[] | null;
    secrecyLevel: number;
    requiredRoles: string[] | null;
    description: string | null;
    publishedAt: string | null;
  };
};

export function snapshotBook(book: BookWithMetadata): SerializedBookSnapshot {
  return {
    id: book.id,
    hash: book.hash,
    format: book.format,
    title: book.title,
    author: book.author,
    fileKey: book.fileKey,
    fileSize: book.fileSize,
    coverKey: book.coverKey,
    uploadedAt: book.uploadedAt.toISOString(),
    metadata: {
      bookId: book.metadata.bookId,
      category: book.metadata.category,
      departments: book.metadata.departments,
      secrecyLevel: book.metadata.secrecyLevel,
      requiredRoles: book.metadata.requiredRoles,
      description: book.metadata.description,
      publishedAt: book.metadata.publishedAt ? book.metadata.publishedAt.toISOString() : null,
    },
  };
}

export type WriteAuditInput = {
  /**
   * iSungrow `userNo` (machine PK, ADR-3 — matches C-side). For dev / test
   * mock users (`admin`, `alice`, `bob`) callers should pass the `'mock-'`
   * prefixed string the resolver returns so the row can never collide with
   * a real numeric iSungrow user number.
   */
  userNo: string;
  /** `null` for `delete` — FK is `ON DELETE SET NULL` so the row survives. */
  bookId: string | null;
  action: AuditAction;
  details: AuditDetails;
};

/**
 * Insert a row into `audit_log`. Returns the inserted row's id so callers
 * can correlate the audit entry with other logs.
 *
 * Throws on DB error — caller decides whether to swallow (the route handlers
 * don't, but a future batch job might).
 */
export async function writeAudit(db: Db, input: WriteAuditInput): Promise<string> {
  const [row] = await db
    .insert(auditLog)
    .values({
      userNo: input.userNo,
      bookId: input.bookId,
      action: input.action,
      details: input.details,
    })
    .returning({ id: auditLog.id });
  if (!row) throw new Error('Failed to insert audit_log row');
  return row.id;
}
