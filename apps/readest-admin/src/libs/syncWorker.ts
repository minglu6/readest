/**
 * P2 sync worker — admin Postgres `books` → Supabase `books` fan-out.
 *
 * The admin app owns the canonical book roster; readers (the user app) pull
 * books from Supabase via the existing C-side sync flow. We bridge the two
 * by computing `(book, user_no)` pairs based on `book_metadata.departments`
 * × Supabase `user_registry.departments`, then upserting one Supabase
 * `books` row per pair (keyed by `(user_id, book_hash)` — matches the
 * upstream C-side conflict target).
 *
 * Resilience model:
 *
 *   - `sync_log` tracks every successful pair so each tick is idempotent.
 *   - `sync_dlq` retries up to 3 times with a 60s cooldown; on retry
 *     success the dlq row is deleted and the pair lands in `sync_log`.
 *
 * P2 scope (this module):
 *   - Pure helpers: `expandDepartments`, `transformAdminBookForSupabase`.
 *   - Orchestrator: `runSyncTick({ bookId? })` — full or per-book tick.
 *
 * Out of scope (separate tasks):
 *   - Cron scheduler config (Vercel/Cloudflare).
 *   - Fire-and-forget push trigger from POST /api/admin/books (P3).
 *   - Delete / update propagation (P4).
 *   - Pagination / worker pool (P5 — demo scale only here).
 */

import { and, eq, inArray, isNull, lt, or } from 'drizzle-orm';
import { getDb } from '@/db/client';
import {
  bookCollectionItems,
  bookCollections,
  books as booksTable,
  bookMetadata,
  isOcrHeld,
  syncDlq,
  syncLog,
  type SyncDlqRow,
} from '@/db/schema';
import { logSyncEvent } from '@/libs/syncLogger';
import { getSupabaseAdmin } from '@/libs/supabaseAdmin';

/** Metrics returned by `runSyncTick` so callers (cron, future UI) can log them. */
export type TickMetrics = {
  /** New `(book, user)` pairs the worker attempted to fan out this tick. */
  fannedOut: number;
  /** Pairs that successfully landed in Supabase + `sync_log`. */
  succeeded: number;
  /** Pairs that failed to fan out this tick (including dlq retries). */
  failed: number;
  /** New dlq rows created this tick (first-time failures). */
  dlqEntries: number;
  /** Dlq rows the worker retried this tick (regardless of outcome). */
  dlqRetries: number;
};

/** Subset of Supabase `user_registry` needed by the fan-out math. */
export type UserRegistryRow = {
  user_no: string;
  departments: string[] | null;
};

/**
 * Admin-side book shape we operate on. Matches `books JOIN book_metadata`
 * projected to the fields we actually need for the Supabase upsert.
 *
 * `metadata` is optional because the JOIN can produce `null` for orphan
 * book rows (shouldn't happen in production but we still handle it
 * defensively — orphans are simply skipped by `expandDepartments`).
 */
/** One denormalised collection membership the user-app surfaces per book. */
export type BookCollectionRef = {
  name: string;
  is_featured: boolean;
};

export type BookForFanout = {
  id: string;
  hash: string;
  format: string;
  title: string;
  author: string | null;
  uploadedAt: Date;
  /** MinIO cover object key (`books/cover/<hash>.<ext>`) or null when no cover. */
  coverKey: string | null;
  /** Collections (书单/合集) this book belongs to; `[]` when unfiled. */
  collections: BookCollectionRef[];
  metadata: {
    departments: string[] | null;
    description: string | null;
  } | null;
};

/**
 * Shape of the Supabase `books` row we upsert. Mirrors the column set used by
 * `apps/readest-app/src/utils/transform.ts → transformBookToDB`, with the
 * fan-out-irrelevant fields nulled out (groups, tags, progress, etc. are
 * per-user reading state — admin-uploaded books start with none of those).
 */
export type SupabaseBookRow = {
  user_id: string;
  book_hash: string;
  format: string;
  title: string;
  author: string | null;
  created_at: string;
  updated_at: string;
  uploaded_at: string;
  deleted_at: null;
  meta_hash: null;
  group_id: null;
  group_name: null;
  tags: null;
  progress: null;
  reading_status: null;
  source_title: null;
  metadata: string | null;
  /**
   * Remote cover path the user-app proxy resolves (Epic A3), or null when the
   * admin book has no cover. Relative so it works behind the user-app domain;
   * the consuming `/api/storage/cover` route lands in B4.
   */
  cover_url: string | null;
  /**
   * Denormalised collection membership (Epic B3). Array of `{ name,
   * is_featured }`; `[]` when the book is unfiled. supabase-js serialises the
   * array straight into the `jsonb` column.
   */
  collections: BookCollectionRef[];
};

/** DLQ retry policy — keep in lockstep with the cron tick cadence. */
const DLQ_MAX_RETRIES = 3;
const DLQ_COOLDOWN_MS = 60_000;

/**
 * Pure helper — given a book's allowed departments + the full user list,
 * returns the `user_no[]` who can see it under the fan-out rules:
 *
 *   - book.departments === null     → []   (no visibility; admin forgot to set)
 *   - book.departments includes '*' → every user
 *   - else                          → users where:
 *       * user.departments contains '*' (org-wide), OR
 *       * user.departments shares at least one entry with book.departments
 *
 * The function does not touch the secrecyLevel — that's deliberately a
 * separate concern enforced by the user-side reader UI (and by the admin
 * `bookVisibleToUser` filter for OPDS / direct download). Fan-out only
 * decides whether a row is materialised in Supabase; secrecy controls
 * whether the user can actually open it.
 */
export function expandDepartments(bookDepts: string[] | null, users: UserRegistryRow[]): string[] {
  if (!bookDepts || bookDepts.length === 0) return [];
  const orgWideBook = bookDepts.includes('*');
  const result: string[] = [];
  for (const u of users) {
    if (orgWideBook) {
      result.push(u.user_no);
      continue;
    }
    const userDepts = u.departments;
    if (!userDepts || userDepts.length === 0) continue;
    if (userDepts.includes('*')) {
      result.push(u.user_no);
      continue;
    }
    if (userDepts.some((d) => bookDepts.includes(d))) {
      result.push(u.user_no);
    }
  }
  return result;
}

/**
 * Pure helper — shape an admin `BookForFanout` row into the Supabase `books`
 * insert payload, scoped to a specific `user_no`.
 *
 * Field mapping rules:
 *   - `user_id`     = the fan-out target's `userNo` (iSungrow PK).
 *   - `book_hash`   = admin `books.hash` (the C-side dedup key).
 *   - `format`/`title`/`author` — direct passthrough.
 *   - `metadata`    = JSON-stringified `{ description }` so user-side parsers
 *                     that read the `metadata` JSON blob find the description
 *                     (mirrors transformBookToDB's `JSON.stringify(metadata)`
 *                     pattern). `null` when no metadata is present.
 *   - timestamps    = ISO strings (`uploaded_at` from admin, `created_at` and
 *                     `updated_at` set to the upload time so the user-side
 *                     library sort order is stable).
 *   - `cover_url`    = a relative user-app proxy path (`/api/storage/cover?hash=
 *                     <hash>`) when the admin book has a cover, else `null`.
 *                     We emit a path (not a presigned MinIO URL) because the
 *                     two MinIO instances have different credentials; the
 *                     user-app proxies the bytes via `GET /api/admin/binary?
 *                     hash=<hash>&kind=cover` server-side (route added in B4).
 *   - `collections` = the book's denormalised collection memberships
 *                     (`[{ name, is_featured }]`); `[]` when unfiled.
 *   - everything else (`meta_hash`, `group_id`, `tags`, `progress`, …) is
 *                     `null` — those are per-user reading state, not
 *                     fan-out concerns.
 */
export function transformAdminBookForSupabase(
  book: BookForFanout,
  userNo: string,
): SupabaseBookRow {
  const uploadedIso = book.uploadedAt.toISOString();
  const description = book.metadata?.description;
  const metadataJson =
    description !== null && description !== undefined ? JSON.stringify({ description }) : null;
  const coverUrl = book.coverKey ? `/api/storage/cover?hash=${book.hash}` : null;
  return {
    user_id: userNo,
    book_hash: book.hash,
    format: book.format,
    title: book.title,
    author: book.author,
    created_at: uploadedIso,
    updated_at: uploadedIso,
    uploaded_at: uploadedIso,
    deleted_at: null,
    meta_hash: null,
    group_id: null,
    group_name: null,
    tags: null,
    progress: null,
    reading_status: null,
    source_title: null,
    metadata: metadataJson,
    cover_url: coverUrl,
    collections: book.collections,
  };
}

/**
 * Internal: attempt one `(book, user)` pair. Returns `true` on success,
 * `false` (with the error message) on failure. The caller is responsible
 * for updating metrics + `sync_log` / `sync_dlq` accordingly.
 */
async function tryFanoutPair(
  book: BookForFanout,
  userNo: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = getSupabaseAdmin();
  try {
    const row = transformAdminBookForSupabase(book, userNo);
    const { error } = await supabase.from('books').upsert(row, { onConflict: 'user_id,book_hash' });
    if (error) {
      return { ok: false, error: error.message };
    }
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg };
  }
}

/**
 * Main orchestrator. Called by:
 *   - The cron endpoint POST /api/admin/sync-tick (no opts → full scan).
 *   - Future P3 push trigger from POST /api/admin/books ({ bookId } → narrow scan).
 *
 * Flow:
 *   0. Retry eligible DLQ rows (retry_count < 3 AND cooldown elapsed).
 *   1. Load admin books (filtered to `opts.bookId` when provided).
 *   2. Load Supabase `user_registry`.
 *   3. For each book, compute the `user_no[]` via `expandDepartments`.
 *   4. Skip pairs already in `sync_log` (cheap in-memory set).
 *   5. For each remaining pair: upsert Supabase + insert `sync_log` on success,
 *      otherwise create/bump a `sync_dlq` row.
 *
 * Returns `TickMetrics` for the caller to log / surface.
 */
export async function runSyncTick(opts: { bookId?: string } = {}): Promise<TickMetrics> {
  const { db } = getDb();
  const supabase = getSupabaseAdmin();
  const metrics: TickMetrics = {
    fannedOut: 0,
    succeeded: 0,
    failed: 0,
    dlqEntries: 0,
    dlqRetries: 0,
  };

  // --- 0. DLQ retry pass --------------------------------------------------
  const cooldownThreshold = new Date(Date.now() - DLQ_COOLDOWN_MS);
  const dlqCandidates: SyncDlqRow[] = await db
    .select()
    .from(syncDlq)
    .where(
      and(
        lt(syncDlq.retryCount, DLQ_MAX_RETRIES),
        or(isNull(syncDlq.lastRetryAt), lt(syncDlq.lastRetryAt, cooldownThreshold)),
      ),
    );

  // Hydrate book payloads for DLQ retries in one query so we don't N+1.
  const dlqBookIds = Array.from(new Set(dlqCandidates.map((r) => r.bookId)));
  const dlqBooks = dlqBookIds.length > 0 ? await loadBooksByIds(db, dlqBookIds) : [];
  const dlqBookById = new Map(dlqBooks.map((b) => [b.id, b] as const));

  for (const dlqRow of dlqCandidates) {
    metrics.dlqRetries++;
    const book = dlqBookById.get(dlqRow.bookId);
    // Skip OCR-held books — they must not fan out until promote/bypass.
    // `loadBooksByIds` already drops held books, so a missing map entry after
    // a present id means the book is held (or was deleted mid-tick).
    if (!book) {
      continue;
    }
    const outcome = await tryFanoutPair(book, dlqRow.userNo);
    if (outcome.ok) {
      // Delete the dlq row + record sync_log. Two writes is fine — they're
      // independent rows; if either fails the next tick re-tries naturally.
      await db.delete(syncDlq).where(eq(syncDlq.id, dlqRow.id));
      await db
        .insert(syncLog)
        .values({ bookId: dlqRow.bookId, userNo: dlqRow.userNo })
        .onConflictDoNothing();
      metrics.succeeded++;
    } else {
      metrics.failed++;
      await db
        .update(syncDlq)
        .set({
          retryCount: dlqRow.retryCount + 1,
          lastRetryAt: new Date(),
          error: outcome.error,
        })
        .where(eq(syncDlq.id, dlqRow.id));
    }
  }

  // --- 1. Load admin books ------------------------------------------------
  const adminBooks = await loadAdminBooks(db, opts.bookId);
  if (adminBooks.length === 0) {
    logSyncEvent('info', 'tick', { metrics });
    return metrics;
  }

  // --- 2. Load user_registry from Supabase --------------------------------
  const { data: usersData, error: usersErr } = await supabase
    .from('user_registry')
    .select('user_no, departments');
  if (usersErr) {
    throw new Error(`user_registry fetch failed: ${usersErr.message}`);
  }
  const users: UserRegistryRow[] = (usersData ?? []) as UserRegistryRow[];

  // --- 4. Cache the already-synced pair set so step 5 can O(1)-skip ------
  // (We load the full sync_log into memory — fine at demo scale; P5 will
  // narrow this to the pairs we're about to attempt once the table grows.)
  const existingPairs = await loadSyncedPairSet(db);
  // Pairs currently in DLQ are handled by the retry pass (step 0) — re-attempting
  // them from the fan-out pass would double-fire the upsert + double-bump
  // `retry_count`, and would also re-attempt pairs at `retry_count = 3` that
  // step 0 deliberately skipped per the PRD's "human-only" terminal policy.
  const existingDlqPairs = await loadDlqPairSet(db);

  // --- 3 + 5. Fan-out -----------------------------------------------------
  for (const book of adminBooks) {
    const userNos = expandDepartments(book.metadata?.departments ?? null, users);
    for (const userNo of userNos) {
      const key = pairKey(book.id, userNo);
      if (existingPairs.has(key)) continue;
      if (existingDlqPairs.has(key)) continue;
      metrics.fannedOut++;
      const outcome = await tryFanoutPair(book, userNo);
      if (outcome.ok) {
        await db.insert(syncLog).values({ bookId: book.id, userNo }).onConflictDoNothing();
        metrics.succeeded++;
      } else {
        metrics.failed++;
        // No existing-row lookup needed — by construction this pair has no
        // DLQ row (`existingDlqPairs` was checked above), so this is a
        // first-time failure.
        await db.insert(syncDlq).values({
          bookId: book.id,
          userNo,
          error: outcome.error,
          retryCount: 1,
          lastRetryAt: new Date(),
        });
        metrics.dlqEntries++;
      }
    }
  }

  logSyncEvent('info', 'tick', { metrics });
  return metrics;
}

// ---- Internals ------------------------------------------------------------

function pairKey(bookId: string, userNo: string): string {
  return `${bookId}|${userNo}`;
}

/**
 * Load admin books (optionally narrowed to a single `bookId`) joined with
 * their metadata, projected to the `BookForFanout` shape.
 */
async function loadAdminBooks(
  db: ReturnType<typeof getDb>['db'],
  bookId?: string,
): Promise<BookForFanout[]> {
  const baseQuery = db
    .select({
      id: booksTable.id,
      hash: booksTable.hash,
      format: booksTable.format,
      title: booksTable.title,
      author: booksTable.author,
      uploadedAt: booksTable.uploadedAt,
      coverKey: booksTable.coverKey,
      ocrStatus: booksTable.ocrStatus,
      departments: bookMetadata.departments,
      description: bookMetadata.description,
    })
    .from(booksTable)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, booksTable.id));
  const rows = await (bookId ? baseQuery.where(eq(booksTable.id, bookId)) : baseQuery);
  // OCR hold gate: scanned PDFs stay out of fan-out until completed/bypassed.
  const publishable = rows.filter((r) => !isOcrHeld(r.ocrStatus));
  const collectionsByBook = await loadCollectionsForBooks(
    db,
    publishable.map((r) => r.id),
  );
  return publishable.map((r) => ({
    id: r.id,
    hash: r.hash,
    format: r.format,
    title: r.title,
    author: r.author,
    uploadedAt: r.uploadedAt,
    coverKey: r.coverKey,
    collections: collectionsByBook.get(r.id) ?? [],
    metadata:
      r.departments !== null || r.description !== null
        ? { departments: r.departments, description: r.description }
        : null,
  }));
}

/**
 * Load a specific set of admin books by id (DLQ retry pass). The set is
 * typically small (failed pairs only) so an `IN (?)` query is the cheapest
 * way to avoid an N+1 when retrying a backlog.
 */
async function loadBooksByIds(
  db: ReturnType<typeof getDb>['db'],
  ids: string[],
): Promise<BookForFanout[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: booksTable.id,
      hash: booksTable.hash,
      format: booksTable.format,
      title: booksTable.title,
      author: booksTable.author,
      uploadedAt: booksTable.uploadedAt,
      coverKey: booksTable.coverKey,
      ocrStatus: booksTable.ocrStatus,
      departments: bookMetadata.departments,
      description: bookMetadata.description,
    })
    .from(booksTable)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, booksTable.id))
    .where(inArray(booksTable.id, ids));
  const publishable = rows.filter((r) => !isOcrHeld(r.ocrStatus));
  const collectionsByBook = await loadCollectionsForBooks(
    db,
    publishable.map((r) => r.id),
  );
  return publishable.map((r) => ({
    id: r.id,
    hash: r.hash,
    format: r.format,
    title: r.title,
    author: r.author,
    uploadedAt: r.uploadedAt,
    coverKey: r.coverKey,
    collections: collectionsByBook.get(r.id) ?? [],
    metadata:
      r.departments !== null || r.description !== null
        ? { departments: r.departments, description: r.description }
        : null,
  }));
}

/**
 * Load the denormalised collection memberships for a set of books in one
 * query, returning a `bookId -> BookCollectionRef[]` map. A book in multiple
 * collections gets multiple entries (preserving the many-to-many relationship
 * once it lands in the Supabase `collections` jsonb column). Books with no
 * membership simply don't appear in the map (callers default to `[]`).
 */
async function loadCollectionsForBooks(
  db: ReturnType<typeof getDb>['db'],
  bookIds: string[],
): Promise<Map<string, BookCollectionRef[]>> {
  const byBook = new Map<string, BookCollectionRef[]>();
  if (bookIds.length === 0) return byBook;
  const rows = await db
    .select({
      bookId: bookCollectionItems.bookId,
      name: bookCollections.name,
      isFeatured: bookCollections.isFeatured,
    })
    .from(bookCollectionItems)
    .innerJoin(bookCollections, eq(bookCollections.id, bookCollectionItems.collectionId))
    .where(inArray(bookCollectionItems.bookId, bookIds));
  for (const r of rows) {
    const list = byBook.get(r.bookId) ?? [];
    list.push({ name: r.name, is_featured: r.isFeatured });
    byBook.set(r.bookId, list);
  }
  return byBook;
}

/**
 * Load all `(book_id, user_no)` pairs already in `sync_log` as a set for
 * cheap membership checks. Demo-scale only; P5 will narrow this query.
 */
async function loadSyncedPairSet(db: ReturnType<typeof getDb>['db']): Promise<Set<string>> {
  const rows = await db.select({ bookId: syncLog.bookId, userNo: syncLog.userNo }).from(syncLog);
  return new Set(rows.map((r) => pairKey(r.bookId, r.userNo)));
}

/**
 * Load all `(book_id, user_no)` pairs currently in `sync_dlq` as a set so
 * the fan-out pass can skip pairs that step 0 (retry pass) owns. This
 * prevents double-bumping `retry_count` on the same tick and stops the
 * fan-out pass from re-attempting terminally-failed pairs (`retry_count >= 3`).
 */
async function loadDlqPairSet(db: ReturnType<typeof getDb>['db']): Promise<Set<string>> {
  const rows = await db.select({ bookId: syncDlq.bookId, userNo: syncDlq.userNo }).from(syncDlq);
  return new Set(rows.map((r) => pairKey(r.bookId, r.userNo)));
}

// =========================================================================
// P4 — delete / departments-change / new-user backfill propagation
// =========================================================================

/** Metrics for `runBookDeletionSync`. */
export type DeletionMetrics = {
  /** Number of Supabase `books` rows removed (across all users). */
  booksDeleted: number;
};

/** Metrics for `runDepartmentsChangeSync`. */
export type DepartmentsChangeMetrics = {
  /** Pairs added because the user joined the visible set. */
  added: number;
  /** Add attempts that failed (Supabase upsert / sync_log insert). */
  addedFailed: number;
  /** Pairs removed because the user left the visible set. */
  removed: number;
  /** Remove attempts that failed (Supabase delete / admin cleanup). */
  removedFailed: number;
};

/** Metrics for `runUserBackfillSync`. */
export type BackfillMetrics = {
  /** Total books visible to the user. */
  eligible: number;
  /** Pairs newly fanned out to Supabase + recorded in sync_log. */
  backfilled: number;
  /** Eligible pairs skipped because already in sync_log or sync_dlq. */
  skipped: number;
  /** Eligible pairs that failed to fan out (now in sync_dlq). */
  failed: number;
};

/** Metrics for `runCoverUrlPropagation`. */
export type CoverPropagationMetrics = {
  /** Number of Supabase `books` rows whose `cover_url` was updated. */
  coverUpdated: number;
};

/**
 * Cover backfill (A2 follow-up) — propagate a freshly-written cover to the
 * already-synced Supabase rows.
 *
 * When an operator backfills a cover onto an existing book (POST
 * `/api/admin/books/:id/cover`), the admin `coverKey` is set but every
 * Supabase `books` row already fanned out for that hash still carries
 * `cover_url = null` (the normal `runSyncTick` fan-out is idempotent and skips
 * pairs already in `sync_log`, so it never re-touches the existing rows).
 *
 * This helper closes that gap by issuing a **narrow UPDATE** that touches ONLY
 * the `cover_url` column for every live row of the hash:
 *
 *   UPDATE books SET cover_url = '/api/storage/cover?hash=<hash>'
 *   WHERE book_hash = <hash> AND deleted_at IS NULL
 *
 * ⚠️ It MUST stay an UPDATE, never an upsert: the existing rows hold per-user
 * reading state (`progress`, `reading_status`, `group_id`, `tags`, …) that a
 * full-row upsert would clobber. Scoping the `.update()` to the single
 * `cover_url` column guarantees we never disturb that state.
 *
 * Failures are LOGGED, not retried — a missing cover propagation just means
 * the user keeps seeing the placeholder until the next cron tick or a manual
 * re-run; it never corrupts data.
 */
export async function runCoverUrlPropagation(bookHash: string): Promise<CoverPropagationMetrics> {
  const supabase = getSupabaseAdmin();
  const metrics: CoverPropagationMetrics = { coverUpdated: 0 };
  const coverUrl = `/api/storage/cover?hash=${bookHash}`;
  // `.update()` with a single-column payload + `.select()` so Supabase returns
  // the affected rows for the count. Scoped to live rows only so a soft-deleted
  // book doesn't get a stale cover resurrected.
  const { data, error } = await supabase
    .from('books')
    .update({ cover_url: coverUrl })
    .eq('book_hash', bookHash)
    .is('deleted_at', null)
    .select('user_id');
  if (error) {
    logSyncEvent('error', 'coverPropagationSupabaseUpdateFailed', {
      bookHash,
      error: error.message,
    });
    return metrics;
  }
  metrics.coverUpdated = Array.isArray(data) ? data.length : 0;
  logSyncEvent('info', 'coverPropagation', { bookHash, metrics });
  return metrics;
}

/**
 * P4 — DELETE propagation (SOFT delete / tombstone).
 *
 * Called by `triggerSyncDeleteAsync` from the admin DELETE
 * `/api/admin/books/:id` handler AFTER the admin row has been hard-deleted.
 * Admin `sync_log` / `sync_dlq` rows for the book are already gone (FK
 * CASCADE), so this function only needs to tombstone the Supabase `books` rows.
 *
 * ⚠️ This must be a soft delete (set `deleted_at`), NOT a hard `.delete()`.
 * The user-side incremental pull (`/api/sync?since=…`) only returns rows whose
 * `updated_at` OR `deleted_at` advanced past the client cursor. A hard DELETE
 * leaves NO row to match, so a reader that already pulled the book keeps the
 * stale copy in its local `library.json` forever (the "admin deleted it from
 * the cloud but it still shows on the device" bug). Writing a tombstone
 * (`deleted_at = now`, and bumping `updated_at = now` so both pull predicates
 * catch it) makes the next `?since=` pull deliver the deletion, and the
 * user-app's sync merge (`useBooksSync` / `transformBookFromDB`) drops the
 * book locally.
 *
 * `book_hash` is the join key because by the time we're called the admin row
 * is gone (no `book.id`-based lookup possible) — and the hash is the C-side
 * dedup key already shared across the two systems. Scoped to live rows
 * (`deleted_at IS NULL`) so re-deleting an already-tombstoned book is an
 * idempotent no-op and the metric counts only rows actually tombstoned this
 * run. Mirrors the narrow single-purpose UPDATE shape of
 * `runCoverUrlPropagation`; per-user reading state columns are untouched.
 *
 * Failures are LOGGED, not retried — the residual live Supabase rows are
 * user-visible "phantom" books that 404 on download (the user-side reader
 * already shows an error toast for that). Manual SQL cleanup is the documented
 * recovery.
 */
export async function runBookDeletionSync(bookHash: string): Promise<DeletionMetrics> {
  const supabase = getSupabaseAdmin();
  const metrics: DeletionMetrics = { booksDeleted: 0 };
  const now = new Date().toISOString();
  // Soft delete: stamp a tombstone instead of removing the row, so the
  // user-side `?since=` pull can deliver the deletion. `.select()` returns the
  // affected rows so we can count what was tombstoned; scoped to live rows so
  // the operation is idempotent.
  const { data, error } = await supabase
    .from('books')
    .update({ deleted_at: now, updated_at: now })
    .eq('book_hash', bookHash)
    .is('deleted_at', null)
    .select('user_id');
  if (error) {
    logSyncEvent('error', 'deletionSyncSupabaseDeleteFailed', {
      bookHash,
      error: error.message,
    });
    return metrics;
  }
  metrics.booksDeleted = Array.isArray(data) ? data.length : 0;
  logSyncEvent('info', 'deletionSync', { bookHash, metrics });
  return metrics;
}

/**
 * P4 — PUT departments propagation.
 *
 * Called by `triggerDepartmentsChangeAsync` from the admin PUT
 * `/api/admin/books/:id` handler AFTER `book_metadata.departments` has been
 * updated. Diffs old vs new visible-user sets and applies:
 *
 *   - Added users → upsert Supabase `books` + insert `sync_log` (same path
 *     as `runSyncTick` fan-out, on-conflict do nothing for idempotency).
 *   - Removed users → delete Supabase `books`, delete admin `sync_log` /
 *     `sync_dlq` rows for the pair so a future re-add re-fans-out cleanly.
 *
 * Each per-user step is independent — one user's failure does not block
 * the rest. Failures bump `removedFailed` / `addedFailed`. Removed-user
 * residue is best-effort cleanup (the user simply continues to see a book
 * they shouldn't until the next PUT or the cron tick reconciles).
 */
export async function runDepartmentsChangeSync(
  bookId: string,
  oldDepts: string[] | null,
  newDepts: string[] | null,
): Promise<DepartmentsChangeMetrics> {
  const { db } = getDb();
  const supabase = getSupabaseAdmin();
  const metrics: DepartmentsChangeMetrics = {
    added: 0,
    addedFailed: 0,
    removed: 0,
    removedFailed: 0,
  };

  // 1. Hydrate the admin book payload — need hash + metadata for the upsert.
  const books = await loadBooksByIds(db, [bookId]);
  const book = books[0];
  if (!book) {
    // Book was deleted between the PUT response + this trigger firing. The
    // DELETE handler's `runBookDeletionSync` will clear Supabase rows; we
    // have nothing useful to do here.
    logSyncEvent('warn', 'departmentsChangeBookMissing', { bookId });
    return metrics;
  }

  // 2. Load user_registry so we can expand both old + new department lists.
  const { data: usersData, error: usersErr } = await supabase
    .from('user_registry')
    .select('user_no, departments');
  if (usersErr) {
    logSyncEvent('error', 'departmentsChangeUserRegistryFetchFailed', {
      bookId,
      error: usersErr.message,
    });
    return metrics;
  }
  const users: UserRegistryRow[] = (usersData ?? []) as UserRegistryRow[];

  // 3. Diff: who newly sees / who lost access.
  const oldUserNos = new Set(expandDepartments(oldDepts, users));
  const newUserNos = new Set(expandDepartments(newDepts, users));
  const addedUsers: string[] = [];
  const removedUsers: string[] = [];
  for (const u of newUserNos) if (!oldUserNos.has(u)) addedUsers.push(u);
  for (const u of oldUserNos) if (!newUserNos.has(u)) removedUsers.push(u);

  // 4. Added: same path as runSyncTick fan-out (upsert + sync_log insert).
  for (const userNo of addedUsers) {
    const outcome = await tryFanoutPair(book, userNo);
    if (outcome.ok) {
      try {
        await db.insert(syncLog).values({ bookId: book.id, userNo }).onConflictDoNothing();
        metrics.added++;
      } catch (err) {
        logSyncEvent('error', 'departmentsChangeSyncLogInsertFailed', {
          bookId,
          userNo,
          error: err instanceof Error ? err.message : String(err),
        });
        metrics.addedFailed++;
      }
    } else {
      logSyncEvent('error', 'departmentsChangeUpsertFailed', {
        bookId,
        userNo,
        error: outcome.error,
      });
      metrics.addedFailed++;
    }
  }

  // 5. Removed: delete Supabase row + clean admin sync_log + sync_dlq.
  for (const userNo of removedUsers) {
    try {
      const { error: delErr } = await supabase
        .from('books')
        .delete()
        .eq('user_id', userNo)
        .eq('book_hash', book.hash);
      if (delErr) {
        logSyncEvent('error', 'departmentsChangeSupabaseDeleteFailed', {
          bookId,
          userNo,
          error: delErr.message,
        });
        metrics.removedFailed++;
        continue;
      }
      // Clean admin sync_log + sync_dlq for the (book, user) pair so a
      // future re-add can fan out fresh.
      await db.delete(syncLog).where(and(eq(syncLog.bookId, book.id), eq(syncLog.userNo, userNo)));
      await db.delete(syncDlq).where(and(eq(syncDlq.bookId, book.id), eq(syncDlq.userNo, userNo)));
      metrics.removed++;
    } catch (err) {
      logSyncEvent('error', 'departmentsChangeCleanupFailed', {
        bookId,
        userNo,
        error: err instanceof Error ? err.message : String(err),
      });
      metrics.removedFailed++;
    }
  }

  logSyncEvent('info', 'departmentsChangeSync', { bookId, metrics });
  return metrics;
}

/**
 * P4 — new-user backfill.
 *
 * Called by the readest-app registry endpoint via a cross-app HTTP POST to
 * `/api/admin/sync-user-backfill` after a fresh user upserts their
 * `user_registry` row. Walks every admin book and fans out the ones the
 * user can see (mirrors `runSyncTick`'s fan-out path scoped to one user).
 *
 * Skips pairs already in `sync_log` (someone else's cron tick beat us to
 * the user) or `sync_dlq` (the retry pass owns those — bumping them here
 * would double-fire upserts).
 *
 * Failures land in `sync_dlq` for cron retry — same fault tolerance as
 * `runSyncTick`. The endpoint then surfaces the metrics to the caller for
 * observability.
 */
export async function runUserBackfillSync(userNo: string): Promise<BackfillMetrics> {
  const { db } = getDb();
  const supabase = getSupabaseAdmin();
  const metrics: BackfillMetrics = { eligible: 0, backfilled: 0, skipped: 0, failed: 0 };

  // 1. Look up the user's department list from Supabase.
  const { data: userRow, error: userErr } = await supabase
    .from('user_registry')
    .select('user_no, departments')
    .eq('user_no', userNo)
    .maybeSingle();
  if (userErr) {
    logSyncEvent('error', 'backfillUserRegistryFetchFailed', {
      userNo,
      error: userErr.message,
    });
    return metrics;
  }
  if (!userRow) {
    logSyncEvent('warn', 'backfillUserNotRegistered', { userNo });
    return metrics;
  }
  const user: UserRegistryRow = userRow as UserRegistryRow;

  // 2. Load every admin book (with metadata).
  const adminBooks = await loadAdminBooks(db);

  // 3. Cache existing sync_log + sync_dlq pairs so we can O(1)-skip.
  const existingPairs = await loadSyncedPairSet(db);
  const existingDlqPairs = await loadDlqPairSet(db);

  // 4. Per-book: is this user visible? then attempt fan-out / skip / DLQ.
  for (const book of adminBooks) {
    const visibleUsers = expandDepartments(book.metadata?.departments ?? null, [user]);
    if (visibleUsers.length === 0) continue;
    metrics.eligible++;
    const key = pairKey(book.id, userNo);
    if (existingPairs.has(key) || existingDlqPairs.has(key)) {
      metrics.skipped++;
      continue;
    }
    const outcome = await tryFanoutPair(book, userNo);
    if (outcome.ok) {
      try {
        await db.insert(syncLog).values({ bookId: book.id, userNo }).onConflictDoNothing();
        metrics.backfilled++;
      } catch (err) {
        logSyncEvent('error', 'backfillSyncLogInsertFailed', {
          userNo,
          bookId: book.id,
          error: err instanceof Error ? err.message : String(err),
        });
        metrics.failed++;
      }
    } else {
      metrics.failed++;
      try {
        await db.insert(syncDlq).values({
          bookId: book.id,
          userNo,
          error: outcome.error,
          retryCount: 1,
          lastRetryAt: new Date(),
        });
      } catch (err) {
        logSyncEvent('error', 'backfillSyncDlqInsertFailed', {
          userNo,
          bookId: book.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  logSyncEvent('info', 'backfillSync', { userNo, metrics });
  return metrics;
}
