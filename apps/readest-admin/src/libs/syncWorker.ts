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
import { books as booksTable, bookMetadata, syncDlq, syncLog, type SyncDlqRow } from '@/db/schema';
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
export type BookForFanout = {
  id: string;
  hash: string;
  format: string;
  title: string;
  author: string | null;
  uploadedAt: Date;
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
    if (!book) {
      // Book was hard-deleted between the dlq insert and this tick. The FK
      // is `ON DELETE CASCADE` so the dlq row is already gone in steady
      // state, but guard anyway.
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
    console.log('[syncWorker] tick', metrics);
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

  console.log('[syncWorker] tick', metrics);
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
      departments: bookMetadata.departments,
      description: bookMetadata.description,
    })
    .from(booksTable)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, booksTable.id));
  const rows = await (bookId ? baseQuery.where(eq(booksTable.id, bookId)) : baseQuery);
  return rows.map((r) => ({
    id: r.id,
    hash: r.hash,
    format: r.format,
    title: r.title,
    author: r.author,
    uploadedAt: r.uploadedAt,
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
      departments: bookMetadata.departments,
      description: bookMetadata.description,
    })
    .from(booksTable)
    .leftJoin(bookMetadata, eq(bookMetadata.bookId, booksTable.id))
    .where(inArray(booksTable.id, ids));
  return rows.map((r) => ({
    id: r.id,
    hash: r.hash,
    format: r.format,
    title: r.title,
    author: r.author,
    uploadedAt: r.uploadedAt,
    metadata:
      r.departments !== null || r.description !== null
        ? { departments: r.departments, description: r.description }
        : null,
  }));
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
