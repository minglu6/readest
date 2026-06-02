import { integer, jsonb, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * `books`: one row per unique book file (identified by hash).
 * Hash dedupe means re-uploading the same file returns the existing row.
 */
export const books = pgTable('books', {
  id: uuid('id').primaryKey().defaultRandom(),
  hash: text('hash').notNull().unique(),
  format: text('format').notNull(), // 'PDF' | 'EPUB' | ...
  title: text('title').notNull(),
  author: text('author'),
  fileKey: text('file_key').notNull(), // MinIO object key, e.g. books/raw/<hash>.pdf
  fileSize: integer('file_size').notNull(),
  coverKey: text('cover_key'), // MinIO object key, e.g. books/cover/<hash>.jpg
  uploadedAt: timestamp('uploaded_at', { withTimezone: false }).defaultNow().notNull(),
});

/**
 * `book_metadata`: 1:1 with `books`; holds visibility / classification fields.
 */
export const bookMetadata = pgTable('book_metadata', {
  bookId: uuid('book_id')
    .primaryKey()
    .references(() => books.id, { onDelete: 'cascade' }),
  category: text('category'), // 刊物 / 读物 / 报告
  departments: text('departments').array(), // allowed dept list ('*' = company-wide)
  secrecyLevel: integer('secrecy_level').notNull().default(0), // 0..3
  requiredRoles: text('required_roles').array(),
  description: text('description'),
  publishedAt: timestamp('published_at', { withTimezone: false }),
});

/**
 * `audit_log`: business actions on books (upload / update / delete) keyed by
 * iSungrow `userNo` (machine PK, matches C-side ADR-3). Mock dev users have
 * a `'mock-'` prefix on their `user_no` so they can't collide with real
 * numeric iSungrow IDs.
 */
export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userNo: text('user_no').notNull(),
  bookId: uuid('book_id').references(() => books.id, { onDelete: 'set null' }),
  action: text('action').notNull(), // 'view' | 'download' | 'upload' | 'update' | 'delete' (see libs/audit.ts AuditAction)
  details: jsonb('details'), // free-form: ip / progress / etc.
  ts: timestamp('ts', { withTimezone: false }).defaultNow().notNull(),
});

/**
 * `conversion_jobs`: table built in P0-2 but worker integration lands in P3.
 */
export const conversionJobs = pgTable('conversion_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: uuid('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' }),
  targetFormat: text('target_format').notNull(), // 'EPUB'
  status: text('status').notNull().default('pending'), // pending | running | done | failed
  workerLog: text('worker_log'),
  startedAt: timestamp('started_at', { withTimezone: false }),
  finishedAt: timestamp('finished_at', { withTimezone: false }),
  createdAt: timestamp('created_at', { withTimezone: false }).defaultNow().notNull(),
});

/**
 * `admin_users`: LOCAL admin roster — single source of truth for who is allowed
 * to use the admin console. Decoupled from iSungrow role claims (PRD Q2) so a
 * super-admin can be added/removed with a SQL UPDATE.
 *
 *  - `userCode` is the iSungrow human-friendly handle (e.g. 'lightmanlu'),
 *    used as PK because it's how humans recognise an admin.
 *  - `userNo` is the iSungrow machine PK (ADR-3); audit rows reference it.
 *  - `role` is locally-defined: 'super_admin' for now; more flavours later.
 *  - `departments` mirrors the C-side identity contract: `['*']` = company-wide.
 *  - `maxSecrecy` 0..3 mirrors the book secrecy levels.
 */
export const adminUsers = pgTable('admin_users', {
  userCode: text('user_code').primaryKey(),
  userNo: text('user_no').notNull().unique(),
  role: text('role').notNull(), // 'super_admin' | future roles
  departments: text('departments').array(),
  maxSecrecy: integer('max_secrecy').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: false }).defaultNow().notNull(),
  createdBy: text('created_by'),
});

/**
 * `sync_log`: P2 sync worker — one row per successfully fanned-out
 * `(book, user)` pair from admin Postgres → Supabase `books`. Composite
 * PK `(book_id, user_no)` so the worker can skip pairs already synced.
 */
export const syncLog = pgTable(
  'sync_log',
  {
    bookId: uuid('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    userNo: text('user_no').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
    status: text('status').notNull().default('ok'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.bookId, t.userNo] }) }),
);

/**
 * `sync_dlq`: dead-letter queue for `(book, user)` fan-out failures. The
 * worker retries each row up to `retry_count = 3` with a 60s cooldown via
 * `last_retry_at`. On retry success the row is deleted + the pair lands
 * in `sync_log`.
 */
export const syncDlq = pgTable('sync_dlq', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: uuid('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' }),
  userNo: text('user_no').notNull(),
  error: text('error').notNull(),
  retryCount: integer('retry_count').notNull().default(0),
  lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export type BookRow = typeof books.$inferSelect;
export type BookInsert = typeof books.$inferInsert;
export type BookMetadataRow = typeof bookMetadata.$inferSelect;
export type BookMetadataInsert = typeof bookMetadata.$inferInsert;
export type AdminUserRow = typeof adminUsers.$inferSelect;
export type AdminUserInsert = typeof adminUsers.$inferInsert;
export type SyncLogRow = typeof syncLog.$inferSelect;
export type SyncLogInsert = typeof syncLog.$inferInsert;
export type SyncDlqRow = typeof syncDlq.$inferSelect;
export type SyncDlqInsert = typeof syncDlq.$inferInsert;
