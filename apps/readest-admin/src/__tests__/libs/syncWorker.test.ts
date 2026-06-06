/**
 * Tests for `libs/syncWorker.ts` — P2 admin→Supabase fan-out worker.
 *
 * Strategy:
 *   - Pure helpers (`expandDepartments`, `transformAdminBookForSupabase`)
 *     are tested directly with no mocks.
 *   - `runSyncTick` uses a hand-rolled chainable Drizzle mock + a stubbed
 *     `getSupabaseAdmin()` returning a `from().upsert()` / `.select()` stub.
 *     This keeps the worker testable without spinning up Postgres or
 *     hitting a real Supabase instance.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ---- Mocks (hoisted by vitest) -------------------------------------------

vi.mock('@/db/client', () => ({
  getDb: vi.fn(),
}));

vi.mock('@/libs/supabaseAdmin', () => ({
  getSupabaseAdmin: vi.fn(),
}));

import { getDb } from '@/db/client';
import { getSupabaseAdmin } from '@/libs/supabaseAdmin';
import {
  expandDepartments,
  runBookDeletionSync,
  runCoverUrlPropagation,
  runDepartmentsChangeSync,
  runSyncTick,
  runUserBackfillSync,
  transformAdminBookForSupabase,
  type BookForFanout,
  type UserRegistryRow,
} from '@/libs/syncWorker';

// ---- Drizzle chainable mock ----------------------------------------------

/**
 * Build a thenable wrapper that resolves to `rows`. Every chained method
 * (`leftJoin`, `where`, `limit`, `onConflictDoNothing`, etc.) returns `this`
 * so the worker's natural query syntax composes without us having to know
 * exactly which methods are called.
 *
 * Each call also gets logged into `calls` so individual tests can assert on
 * intent (e.g. "an insert into sync_log happened").
 */
type DbCall = { method: string; args: unknown[] };

function makeChainable(resolveTo: unknown, calls: DbCall[]): unknown {
  const obj: Record<string, unknown> = {};
  const methods = [
    'select',
    'from',
    'leftJoin',
    'innerJoin',
    'where',
    'limit',
    'orderBy',
    'insert',
    'values',
    'onConflictDoNothing',
    'update',
    'set',
    'delete',
    'returning',
  ];
  for (const m of methods) {
    obj[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return obj;
    };
  }
  // Thenable so `await` resolves to the queued value.
  obj['then'] = (onFulfilled: (v: unknown) => unknown) =>
    Promise.resolve(resolveTo).then(onFulfilled);
  return obj;
}

type DbStub = {
  calls: DbCall[];
  /** Queue of resolved values for sequential `select(...).from(...)` chains. */
  selectQueue: unknown[];
};

/**
 * Make a DB stub that returns queued rows for each `db.select(...)` chain
 * (in order), and resolves to `undefined` for `.insert` / `.update` /
 * `.delete` chains (matching Drizzle's "no .returning() → no value" behaviour).
 */
function makeDb(selectQueue: unknown[]): { db: unknown; stub: DbStub } {
  const calls: DbCall[] = [];
  const stub: DbStub = { calls, selectQueue: [...selectQueue] };
  const db = {
    select: (...args: unknown[]) => {
      calls.push({ method: 'select', args });
      const next = stub.selectQueue.length > 0 ? stub.selectQueue.shift() : [];
      return makeChainable(next, calls);
    },
    insert: (...args: unknown[]) => {
      calls.push({ method: 'insert', args });
      return makeChainable(undefined, calls);
    },
    update: (...args: unknown[]) => {
      calls.push({ method: 'update', args });
      return makeChainable(undefined, calls);
    },
    delete: (...args: unknown[]) => {
      calls.push({ method: 'delete', args });
      return makeChainable(undefined, calls);
    },
  };
  return { db, stub };
}

// ---- Supabase stub --------------------------------------------------------

type SupabaseFromStub = {
  upsert: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
};

function makeSupabase(opts: {
  users: UserRegistryRow[];
  usersError?: string;
  upsertImpl?: (row: unknown) => Promise<{ error: { message: string } | null }>;
}): { client: unknown; perTable: Map<string, SupabaseFromStub> } {
  const perTable = new Map<string, SupabaseFromStub>();

  // user_registry — only `.select(cols)` is used; the `.select(...)` returns
  // an awaitable shape `{ data, error }`.
  const userRegistryStub: SupabaseFromStub = {
    upsert: vi.fn(),
    select: vi
      .fn()
      .mockResolvedValue(
        opts.usersError
          ? { data: null, error: { message: opts.usersError } }
          : { data: opts.users, error: null },
      ),
  };
  perTable.set('user_registry', userRegistryStub);

  // books — only `.upsert(row, { onConflict })` is used; resolves to
  // `{ error }` matching the supabase-js shape.
  const booksStub: SupabaseFromStub = {
    upsert: vi.fn(opts.upsertImpl ?? (async () => ({ error: null }))) as ReturnType<typeof vi.fn>,
    select: vi.fn(),
  };
  perTable.set('books', booksStub);

  const client = {
    from: (table: string) => {
      const stub = perTable.get(table);
      if (!stub) throw new Error(`Unexpected supabase.from('${table}')`);
      return stub;
    },
  };
  return { client, perTable };
}

const getDbMock = vi.mocked(getDb);
const getSupabaseAdminMock = vi.mocked(getSupabaseAdmin);

beforeEach(() => {
  vi.clearAllMocks();
  // Silence the worker's structured `logSyncEvent('info', 'tick', ...)` JSON line
  // (P5: routed through `console.log`).
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// =========================================================================
// A. expandDepartments matrix
// =========================================================================

describe('expandDepartments', () => {
  const u = (no: string, depts: string[] | null): UserRegistryRow => ({
    user_no: no,
    departments: depts,
  });
  const users = [u('1', ['HR']), u('2', ['ENG']), u('3', ['*']), u('4', null), u('5', [])];

  it('returns [] when book.departments is null', () => {
    expect(expandDepartments(null, users)).toEqual([]);
  });

  it('returns [] when book.departments is empty', () => {
    expect(expandDepartments([], users)).toEqual([]);
  });

  it('returns all users when book.departments contains "*"', () => {
    expect(expandDepartments(['*'], users).sort()).toEqual(['1', '2', '3', '4', '5'].sort());
  });

  it('matches users whose departments intersect the book departments', () => {
    expect(expandDepartments(['HR'], users).sort()).toEqual(['1', '3'].sort());
  });

  it('treats user.departments=["*"] as a match for any specific book department', () => {
    expect(expandDepartments(['ENG'], users).sort()).toEqual(['2', '3'].sort());
  });

  it('excludes users with null or empty departments when the book is not org-wide', () => {
    expect(expandDepartments(['HR'], [u('a', null), u('b', [])])).toEqual([]);
  });

  it('handles multi-dept book + multi-dept user intersection', () => {
    const multi = [u('m1', ['HR', 'ENG']), u('m2', ['LEGAL'])];
    expect(expandDepartments(['ENG', 'PM'], multi)).toEqual(['m1']);
  });
});

// =========================================================================
// B. transformAdminBookForSupabase field-mapping
// =========================================================================

describe('transformAdminBookForSupabase', () => {
  const uploadedAt = new Date('2026-05-20T10:00:00.000Z');
  const baseBook: BookForFanout = {
    id: 'book-1',
    hash: 'abc123',
    format: 'EPUB',
    title: '测试书',
    author: '张三',
    uploadedAt,
    coverKey: 'books/cover/abc123.jpg',
    collections: [{ name: '曹老师书单', is_featured: true }],
    metadata: { departments: ['HR'], description: '一段简介' },
  };

  it('maps required fields directly + scopes to the target user', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    expect(row.user_id).toBe('user-42');
    expect(row.book_hash).toBe('abc123');
    expect(row.format).toBe('EPUB');
    expect(row.title).toBe('测试书');
    expect(row.author).toBe('张三');
  });

  it('uses uploadedAt for all three timestamps as ISO strings', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    const iso = '2026-05-20T10:00:00.000Z';
    expect(row.uploaded_at).toBe(iso);
    expect(row.created_at).toBe(iso);
    expect(row.updated_at).toBe(iso);
  });

  it('serialises metadata.description into JSON when present', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    expect(row.metadata).toBe(JSON.stringify({ description: '一段简介' }));
  });

  it('emits null metadata when there is no description', () => {
    const row = transformAdminBookForSupabase(
      { ...baseBook, metadata: { departments: ['HR'], description: null } },
      'user-42',
    );
    expect(row.metadata).toBeNull();
  });

  it('emits null metadata when the metadata join row is missing', () => {
    const row = transformAdminBookForSupabase({ ...baseBook, metadata: null }, 'user-42');
    expect(row.metadata).toBeNull();
  });

  it('nulls out reading-state fields the admin does not own', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    expect(row.meta_hash).toBeNull();
    expect(row.group_id).toBeNull();
    expect(row.group_name).toBeNull();
    expect(row.tags).toBeNull();
    expect(row.progress).toBeNull();
    expect(row.reading_status).toBeNull();
    expect(row.source_title).toBeNull();
    expect(row.deleted_at).toBeNull();
  });

  it('maps cover_url to the user-app proxy path when the book has a cover key', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    expect(row.cover_url).toBe('/api/storage/cover?hash=abc123');
  });

  it('emits null cover_url when the book has no cover key', () => {
    const row = transformAdminBookForSupabase({ ...baseBook, coverKey: null }, 'user-42');
    expect(row.cover_url).toBeNull();
  });

  it('passes through the denormalised collections array', () => {
    const row = transformAdminBookForSupabase(baseBook, 'user-42');
    expect(row.collections).toEqual([{ name: '曹老师书单', is_featured: true }]);
  });

  it('preserves multiple collection memberships (many-to-many)', () => {
    const row = transformAdminBookForSupabase(
      {
        ...baseBook,
        collections: [
          { name: '曹老师书单', is_featured: true },
          { name: '推荐', is_featured: false },
        ],
      },
      'user-42',
    );
    expect(row.collections).toEqual([
      { name: '曹老师书单', is_featured: true },
      { name: '推荐', is_featured: false },
    ]);
  });

  it('emits an empty collections array when the book is unfiled', () => {
    const row = transformAdminBookForSupabase({ ...baseBook, collections: [] }, 'user-42');
    expect(row.collections).toEqual([]);
  });
});

// =========================================================================
// C–G. runSyncTick orchestrator
// =========================================================================

describe('runSyncTick', () => {
  it('C. returns 0 metrics when admin books table is empty', async () => {
    const { db } = makeDb([
      [], // 0. dlq candidates
      [], // 1. admin books
      // (worker short-circuits before sync_log fetch when books are empty)
    ]);
    const { client } = makeSupabase({ users: [] });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics).toEqual({
      fannedOut: 0,
      succeeded: 0,
      failed: 0,
      dlqEntries: 0,
      dlqRetries: 0,
    });
  });

  it('D. new pair → supabase upsert called + sync_log inserted + succeeded=1', async () => {
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // 0. dlq candidates (none)
      [bookRow], // 1. admin books (one)
      [], // 1b. collection memberships for the loaded books (none)
      [], // 2. sync_log (no existing pairs)
      [], // 3. sync_dlq pair-set lookup (none)
    ]);
    const { client, perTable } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();

    expect(metrics.fannedOut).toBe(1);
    expect(metrics.succeeded).toBe(1);
    expect(metrics.failed).toBe(0);
    expect(metrics.dlqEntries).toBe(0);

    const booksStub = perTable.get('books')!;
    expect(booksStub.upsert).toHaveBeenCalledTimes(1);
    const [upsertRow, upsertOpts] = booksStub.upsert.mock.calls[0]!;
    expect((upsertRow as { user_id: string }).user_id).toBe('u1');
    expect((upsertRow as { book_hash: string }).book_hash).toBe('h1');
    expect(upsertOpts).toEqual({ onConflict: 'user_id,book_hash' });
  });

  it('D2. book with cover + collection memberships → upsert carries cover_url + collections', async () => {
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'PDF',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: 'books/cover/h1.jpg',
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // 0. dlq candidates (none)
      [bookRow], // 1. admin books (one, has a cover)
      // 1b. collection memberships — the book is in two collections (m2m)
      [
        { bookId: 'book-1', name: '曹老师书单', isFeatured: true },
        { bookId: 'book-1', name: '推荐', isFeatured: false },
      ],
      [], // 2. sync_log (no existing pairs)
      [], // 3. sync_dlq pair-set lookup (none)
    ]);
    const { client, perTable } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics.succeeded).toBe(1);

    const booksStub = perTable.get('books')!;
    const [upsertRow] = booksStub.upsert.mock.calls[0]!;
    expect((upsertRow as { cover_url: string | null }).cover_url).toBe(
      '/api/storage/cover?hash=h1',
    );
    expect((upsertRow as { collections: unknown }).collections).toEqual([
      { name: '曹老师书单', is_featured: true },
      { name: '推荐', is_featured: false },
    ]);
  });

  it('E. pair already in sync_log → skipped + fannedOut=0', async () => {
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // dlq
      [bookRow], // admin books
      [], // collection memberships (none)
      [{ bookId: 'book-1', userNo: 'u1' }], // sync_log existing pair
      [], // sync_dlq pair-set lookup (none)
    ]);
    const { client, perTable } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics).toEqual({
      fannedOut: 0,
      succeeded: 0,
      failed: 0,
      dlqEntries: 0,
      dlqRetries: 0,
    });
    expect(perTable.get('books')!.upsert).not.toHaveBeenCalled();
  });

  it('F. supabase upsert error → metrics.failed=1 + dlqEntries=1 (insert into sync_dlq)', async () => {
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      [], // dlq retry pass — none
      [bookRow], // admin books
      [], // collection memberships (none)
      [], // sync_log existing pairs — none
      [], // sync_dlq pair-set lookup — none (this is a first-time failure)
    ]);
    const { client } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
      upsertImpl: async () => ({ error: { message: 'upstream down' } }),
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics.fannedOut).toBe(1);
    expect(metrics.succeeded).toBe(0);
    expect(metrics.failed).toBe(1);
    expect(metrics.dlqEntries).toBe(1);

    // Assert: at least one db.insert() call carried a sync_dlq insert (the
    // chain layer makes it hard to inspect the table reference directly, but
    // the call count is enough — successes never hit dlq).
    const insertCalls = stub.calls.filter((c) => c.method === 'insert');
    expect(insertCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('F2. pair already in sync_dlq → fan-out pass skips it (step 0 owns the retry)', async () => {
    // Pair has a DLQ row but is in cooldown / max-retry territory. The
    // retry pass (step 0) should be the only place that attempts it; the
    // fan-out pass must not re-fire the upsert + double-bump retry_count.
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // 0. dlq candidates (none eligible — still in cooldown)
      [bookRow], // 1. admin books
      [], // 1b. collection memberships (none)
      [], // 2. sync_log (no successful syncs yet)
      [{ bookId: 'book-1', userNo: 'u1' }], // 3. sync_dlq pair-set lookup → matches pair
    ]);
    const { client, perTable } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics).toEqual({
      fannedOut: 0,
      succeeded: 0,
      failed: 0,
      dlqEntries: 0,
      dlqRetries: 0,
    });
    expect(perTable.get('books')!.upsert).not.toHaveBeenCalled();
  });

  it('G. DLQ retry success → dlq row deleted + sync_log inserted + succeeded=1', async () => {
    const dlqRow = {
      id: 'dlq-1',
      bookId: 'book-1',
      userNo: 'u1',
      error: 'previous failure',
      retryCount: 1,
      lastRetryAt: new Date(Date.now() - 5 * 60_000), // 5 min ago — past cooldown
      createdAt: new Date(),
    };
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      [dlqRow], // 0. dlq candidates
      [bookRow], // 0.5 dlq books-by-id hydration
      [], // 0.6 collection memberships for the dlq book (none)
      [], // 1. admin books (already covered by dlq pass; new scan still runs)
      // (sync_log fetch is skipped because adminBooks is [])
    ]);
    const { client } = makeSupabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runSyncTick();
    expect(metrics.dlqRetries).toBe(1);
    expect(metrics.succeeded).toBe(1);
    expect(metrics.failed).toBe(0);

    // DLQ delete + sync_log insert each issued at least once.
    const deleteCalls = stub.calls.filter((c) => c.method === 'delete');
    const insertCalls = stub.calls.filter((c) => c.method === 'insert');
    expect(deleteCalls.length).toBeGreaterThanOrEqual(1);
    expect(insertCalls.length).toBeGreaterThanOrEqual(1);
  });
});

// =========================================================================
// P4 — Supabase stub helpers (richer chainable for delete/select scenarios)
// =========================================================================

/**
 * Captures one `supabase.from(<table>).<method>(...)` chain. Each call to
 * `.delete()`, `.eq(...)`, `.select(...)`, `.maybeSingle()` etc. is logged
 * here so a test can assert on the exact filter set the worker built.
 */
type SupabaseCall = { method: string; args: unknown[] };

/**
 * P4 chainable supabase client mock.
 *
 * Behaviour per table:
 *
 *   books:
 *     - `.upsert(row, opts)` → thenable resolving to `{ error }`
 *     - `.delete().eq(...).eq(...).select(cols)` → thenable resolving to
 *       `{ data, error }` (worker reads `data` to count rows deleted)
 *     - `.delete().eq(...).eq(...)` → thenable resolving to `{ error }`
 *       (the runDepartmentsChangeSync remove path doesn't .select())
 *
 *   user_registry:
 *     - `.select('user_no, departments')` → thenable resolving to the
 *       configured `{ data, error }` (used by runDepartmentsChangeSync)
 *     - `.select(cols).eq('user_no', u).maybeSingle()` → thenable
 *       resolving to the row for `u` (used by runUserBackfillSync)
 */
function makeP4Supabase(opts: {
  /** Registry rows; consulted both for fan-out + single-user lookup. */
  users?: UserRegistryRow[];
  /** Force the user_registry select to error out. */
  usersError?: string;
  /** Customise the `books.upsert` outcome (default ok). */
  upsertImpl?: () => Promise<{ error: { message: string } | null }>;
  /**
   * Customise the `books.delete` outcome (default ok + `data: rows`). Also
   * drives the `books.update` (soft-delete tombstone) path — both resolve from
   * the same `{ data, error }` shape so a single impl configures either.
   */
  bookDeleteImpl?: () => Promise<{
    data: Array<{ user_id: string }> | null;
    error: { message: string } | null;
  }>;
}): {
  client: unknown;
  calls: { books: SupabaseCall[]; user_registry: SupabaseCall[] };
  /** Payloads passed to `books.update(...)` — lets a test assert the tombstone. */
  bookUpdatePayloads: unknown[];
} {
  const calls = { books: [] as SupabaseCall[], user_registry: [] as SupabaseCall[] };
  const bookUpdatePayloads: unknown[] = [];
  const users = opts.users ?? [];

  const upsertImpl = opts.upsertImpl ?? (async () => ({ error: null as null }));
  const bookDeleteImpl =
    opts.bookDeleteImpl ?? (async () => ({ data: [] as Array<{ user_id: string }>, error: null }));

  const booksHandle = (() => {
    let isDelete = false;
    let isSelectAfterDelete = false;

    const makeThenable = <T>(resolver: () => Promise<T>) => {
      const node: Record<string, unknown> = {};
      node['then'] = (onFulfilled: (v: T) => unknown) => resolver().then(onFulfilled);
      return node;
    };

    const handle: Record<string, unknown> = {};
    handle['upsert'] = (...args: unknown[]) => {
      calls.books.push({ method: 'upsert', args });
      return makeThenable(upsertImpl);
    };
    handle['delete'] = (...args: unknown[]) => {
      calls.books.push({ method: 'delete', args });
      isDelete = true;
      isSelectAfterDelete = false;
      // Return a chain object that supports .eq().eq()....select() and
      // resolves with bookDeleteImpl when awaited (with or without .select()).
      const chain: Record<string, unknown> = {};
      chain['eq'] = (...eqArgs: unknown[]) => {
        calls.books.push({ method: 'eq', args: eqArgs });
        return chain;
      };
      chain['select'] = (...selArgs: unknown[]) => {
        calls.books.push({ method: 'select', args: selArgs });
        isSelectAfterDelete = true;
        return chain;
      };
      chain['then'] = (onFulfilled: (v: unknown) => unknown) =>
        bookDeleteImpl().then((res) => {
          // For non-.select() removes, the worker reads `{ error }` only —
          // returning `data` doesn't matter. For .select() consumers (the
          // deletion sync), the worker reads `data.length`. Both branches
          // are happy with the same shape.
          void isDelete;
          void isSelectAfterDelete;
          return onFulfilled(res);
        });
      return chain;
    };
    // Soft-delete (tombstone) path: `runBookDeletionSync` builds
    // `books.update({ deleted_at, updated_at }).eq('book_hash', h)
    // .is('deleted_at', null).select('user_id')`. Supports the same chain
    // shape as the cover-propagation update and resolves from bookDeleteImpl.
    handle['update'] = (...args: unknown[]) => {
      calls.books.push({ method: 'update', args });
      bookUpdatePayloads.push(args[0]);
      const chain: Record<string, unknown> = {};
      chain['eq'] = (...eqArgs: unknown[]) => {
        calls.books.push({ method: 'eq', args: eqArgs });
        return chain;
      };
      chain['is'] = (...isArgs: unknown[]) => {
        calls.books.push({ method: 'is', args: isArgs });
        return chain;
      };
      chain['select'] = (...selArgs: unknown[]) => {
        calls.books.push({ method: 'select', args: selArgs });
        return chain;
      };
      chain['then'] = (onFulfilled: (v: unknown) => unknown) => bookDeleteImpl().then(onFulfilled);
      return chain;
    };
    return handle;
  })();

  const userRegistryHandle = (() => {
    const handle: Record<string, unknown> = {};
    handle['select'] = (...args: unknown[]) => {
      calls.user_registry.push({ method: 'select', args });
      const chain: Record<string, unknown> = {};
      // For runDepartmentsChangeSync: `.select(...)` is awaited directly.
      chain['then'] = (onFulfilled: (v: unknown) => unknown) =>
        Promise.resolve(
          opts.usersError
            ? { data: null, error: { message: opts.usersError } }
            : { data: users, error: null },
        ).then(onFulfilled);
      // For runUserBackfillSync: `.select(...).eq('user_no', u).maybeSingle()`.
      chain['eq'] = (...eqArgs: unknown[]) => {
        calls.user_registry.push({ method: 'eq', args: eqArgs });
        const filter = eqArgs[1] as string;
        const sub: Record<string, unknown> = {};
        sub['maybeSingle'] = () => {
          calls.user_registry.push({ method: 'maybeSingle', args: [] });
          if (opts.usersError) {
            return Promise.resolve({ data: null, error: { message: opts.usersError } });
          }
          const match = users.find((u) => u.user_no === filter) ?? null;
          return Promise.resolve({ data: match, error: null });
        };
        return sub;
      };
      return chain;
    };
    return handle;
  })();

  const client = {
    from: (table: string) => {
      if (table === 'books') return booksHandle;
      if (table === 'user_registry') return userRegistryHandle;
      throw new Error(`Unexpected supabase.from('${table}')`);
    },
  };
  return { client, calls, bookUpdatePayloads };
}

// =========================================================================
// H. runBookDeletionSync
// =========================================================================

describe('runBookDeletionSync', () => {
  it('H1. SOFT-deletes: UPDATE sets deleted_at+updated_at, scoped to live rows of the hash, counts affected', async () => {
    const { db } = makeDb([]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);

    // Two affected users → data.length = 2.
    const { client, calls, bookUpdatePayloads } = makeP4Supabase({
      bookDeleteImpl: async () => ({
        data: [{ user_id: 'u1' }, { user_id: 'u2' }],
        error: null,
      }),
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runBookDeletionSync('hash-deleteme');
    expect(metrics.booksDeleted).toBe(2);

    // It must be a tombstone UPDATE, never a hard `.delete()` (a hard delete
    // would strand stale copies on devices — the incremental pull needs a row).
    expect(calls.books.some((c) => c.method === 'delete')).toBe(false);
    expect(calls.books.some((c) => c.method === 'update')).toBe(true);

    // The UPDATE stamps both timestamps so the user-side `?since=` pull catches
    // it via either the `deleted_at.gt` or `updated_at.gt` predicate.
    expect(bookUpdatePayloads).toHaveLength(1);
    const payload = bookUpdatePayloads[0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(['deleted_at', 'updated_at']);
    expect(typeof payload['deleted_at']).toBe('string');
    expect(typeof payload['updated_at']).toBe('string');

    // Worker built: .eq('book_hash', hash) → .is('deleted_at', null) → .select('user_id')
    const eqCalls = calls.books.filter((c) => c.method === 'eq');
    expect(eqCalls.length).toBe(1);
    expect(eqCalls[0]!.args).toEqual(['book_hash', 'hash-deleteme']);
    const isCalls = calls.books.filter((c) => c.method === 'is');
    expect(isCalls.length).toBe(1);
    expect(isCalls[0]!.args).toEqual(['deleted_at', null]);
    const selectCalls = calls.books.filter((c) => c.method === 'select');
    expect(selectCalls.length).toBe(1);
  });

  it('H2. supabase update error → metrics.booksDeleted=0, swallowed not thrown', async () => {
    const { db } = makeDb([]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client } = makeP4Supabase({
      bookDeleteImpl: async () => ({ data: null, error: { message: 'supabase 500' } }),
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);
    // Quiet the worker's `logSyncEvent('error', 'deletionSyncSupabaseDeleteFailed', ...)`
    // (P5: routed through `console.error`).
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const metrics = await runBookDeletionSync('hash-x');
    expect(metrics.booksDeleted).toBe(0);
    expect(errSpy).toHaveBeenCalled();
  });
});

// =========================================================================
// H'. runCoverUrlPropagation
// =========================================================================

/**
 * Self-contained supabase stub for the cover-url propagation path. The worker
 * builds `books.update({ cover_url }).eq('book_hash', h).is('deleted_at',
 * null).select('user_id')`; we log every filter so the test can assert the
 * UPDATE touches ONLY `cover_url` and is scoped to live rows of the hash.
 */
function makeCoverPropagationSupabase(
  impl: () => Promise<{
    data: Array<{ user_id: string }> | null;
    error: { message: string } | null;
  }>,
): { client: unknown; calls: SupabaseCall[]; updatePayloads: unknown[] } {
  const calls: SupabaseCall[] = [];
  const updatePayloads: unknown[] = [];
  const booksHandle: Record<string, unknown> = {};
  booksHandle['update'] = (...args: unknown[]) => {
    calls.push({ method: 'update', args });
    updatePayloads.push(args[0]);
    const chain: Record<string, unknown> = {};
    chain['eq'] = (...eqArgs: unknown[]) => {
      calls.push({ method: 'eq', args: eqArgs });
      return chain;
    };
    chain['is'] = (...isArgs: unknown[]) => {
      calls.push({ method: 'is', args: isArgs });
      return chain;
    };
    chain['select'] = (...selArgs: unknown[]) => {
      calls.push({ method: 'select', args: selArgs });
      return chain;
    };
    chain['then'] = (onFulfilled: (v: unknown) => unknown) => impl().then(onFulfilled);
    return chain;
  };
  const client = {
    from: (table: string) => {
      if (table === 'books') return booksHandle;
      throw new Error(`Unexpected supabase.from('${table}')`);
    },
  };
  return { client, calls, updatePayloads };
}

describe('runCoverUrlPropagation', () => {
  it("H'1. UPDATEs only cover_url, scoped to live rows of the hash, counts affected", async () => {
    const { client, calls, updatePayloads } = makeCoverPropagationSupabase(async () => ({
      data: [{ user_id: 'u1' }, { user_id: 'u2' }, { user_id: 'u3' }],
      error: null,
    }));
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runCoverUrlPropagation('hash-cover');
    expect(metrics.coverUpdated).toBe(3);

    // Single-column UPDATE — never an upsert that would clobber reading state.
    expect(updatePayloads).toEqual([{ cover_url: '/api/storage/cover?hash=hash-cover' }]);

    // Scoped to the hash + live rows only.
    const eqCalls = calls.filter((c) => c.method === 'eq');
    expect(eqCalls).toHaveLength(1);
    expect(eqCalls[0]!.args).toEqual(['book_hash', 'hash-cover']);
    const isCalls = calls.filter((c) => c.method === 'is');
    expect(isCalls).toHaveLength(1);
    expect(isCalls[0]!.args).toEqual(['deleted_at', null]);
  });

  it("H'2. supabase error → coverUpdated=0, swallowed not thrown", async () => {
    const { client } = makeCoverPropagationSupabase(async () => ({
      data: null,
      error: { message: 'supabase 500' },
    }));
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const metrics = await runCoverUrlPropagation('hash-x');
    expect(metrics.coverUpdated).toBe(0);
    expect(errSpy).toHaveBeenCalled();
  });
});

// =========================================================================
// I. runDepartmentsChangeSync
// =========================================================================

describe('runDepartmentsChangeSync', () => {
  const bookRowForJoin = {
    id: 'book-1',
    hash: 'hash-1',
    format: 'EPUB',
    title: 'T',
    author: 'A',
    uploadedAt: new Date('2026-05-20T00:00:00Z'),
    coverKey: null,
    departments: ['HR'],
    description: null,
  };

  it('I1. old=null new=["HR"] + HR user → added=1, removed=0; upsert + sync_log insert', async () => {
    const { db, stub } = makeDb([
      [bookRowForJoin], // loadBooksByIds → 1 row
      [], // collection memberships (none)
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u1', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runDepartmentsChangeSync('book-1', null, ['HR']);
    expect(metrics).toEqual({ added: 1, addedFailed: 0, removed: 0, removedFailed: 0 });

    // Upsert hit + at least one insert (sync_log).
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(1);
    expect(stub.calls.some((c) => c.method === 'insert')).toBe(true);
    // No delete from supabase or from admin sync_log/sync_dlq.
    expect(calls.books.filter((c) => c.method === 'delete').length).toBe(0);
    expect(stub.calls.filter((c) => c.method === 'delete').length).toBe(0);
  });

  it('I2. old=["HR"] new=["ENG"] + 2 users → added=1, removed=1; upsert + supabase delete + admin cleanup', async () => {
    const { db, stub } = makeDb([
      [bookRowForJoin], // loadBooksByIds
      [], // collection memberships (none)
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [
        { user_no: 'u-hr', departments: ['HR'] },
        { user_no: 'u-eng', departments: ['ENG'] },
      ],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runDepartmentsChangeSync('book-1', ['HR'], ['ENG']);
    expect(metrics).toEqual({ added: 1, addedFailed: 0, removed: 1, removedFailed: 0 });

    // ENG user got upserted; HR user got Supabase-deleted.
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(1);
    expect(calls.books.filter((c) => c.method === 'delete').length).toBe(1);
    // Admin DB: 1 sync_log insert (for ENG) + 2 admin deletes (sync_log + sync_dlq cleanup for HR).
    expect(stub.calls.filter((c) => c.method === 'insert').length).toBe(1);
    expect(stub.calls.filter((c) => c.method === 'delete').length).toBe(2);
  });

  it('I3. old=["HR"] new=["HR"] + 1 user in HR → added=0 removed=0 (no-op diff)', async () => {
    const { db, stub } = makeDb([
      [bookRowForJoin], // loadBooksByIds
      [], // collection memberships (none)
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runDepartmentsChangeSync('book-1', ['HR'], ['HR']);
    expect(metrics).toEqual({ added: 0, addedFailed: 0, removed: 0, removedFailed: 0 });
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(0);
    expect(calls.books.filter((c) => c.method === 'delete').length).toBe(0);
    expect(stub.calls.filter((c) => c.method === 'insert').length).toBe(0);
    expect(stub.calls.filter((c) => c.method === 'delete').length).toBe(0);
  });

  it('I4. book missing in admin DB → return zero metrics + log, no supabase calls', async () => {
    const { db } = makeDb([
      [], // loadBooksByIds → empty (book was hard-deleted between PUT and trigger)
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const metrics = await runDepartmentsChangeSync('book-gone', ['HR'], ['ENG']);
    expect(metrics).toEqual({ added: 0, addedFailed: 0, removed: 0, removedFailed: 0 });
    expect(calls.books.length).toBe(0);
    expect(calls.user_registry.length).toBe(0);
    expect(warnSpy).toHaveBeenCalled();
  });
});

// =========================================================================
// J. runUserBackfillSync
// =========================================================================

describe('runUserBackfillSync', () => {
  it('J1. user not in registry → all-zero metrics', async () => {
    const { db } = makeDb([]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client } = makeP4Supabase({
      users: [], // no rows means .maybeSingle() returns data: null
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const metrics = await runUserBackfillSync('u-ghost');
    expect(metrics).toEqual({ eligible: 0, backfilled: 0, skipped: 0, failed: 0 });
    expect(warnSpy).toHaveBeenCalled();
  });

  it('J2. 2 visible books, 1 already in sync_log → backfilled=1, skipped=1', async () => {
    const bookA = {
      id: 'book-a',
      hash: 'hash-a',
      format: 'EPUB',
      title: 'A',
      author: null,
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const bookB = {
      id: 'book-b',
      hash: 'hash-b',
      format: 'EPUB',
      title: 'B',
      author: null,
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      // 1. loadAdminBooks (no narrow: 2 rows)
      [bookA, bookB],
      // 1b. collection memberships for the loaded books (none)
      [],
      // 2. sync_log existing pairs (book-a already synced for u-hr)
      [{ bookId: 'book-a', userNo: 'u-hr' }],
      // 3. sync_dlq pair set
      [],
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runUserBackfillSync('u-hr');
    expect(metrics).toEqual({ eligible: 2, backfilled: 1, skipped: 1, failed: 0 });

    // Only one upsert (for book-b); book-a was already in sync_log.
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(1);
    // Exactly one sync_log insert (for the newly backfilled pair).
    expect(stub.calls.filter((c) => c.method === 'insert').length).toBe(1);
  });

  it('J3. eligible pair in sync_dlq → skipped (retry pass owns it)', async () => {
    const bookA = {
      id: 'book-a',
      hash: 'hash-a',
      format: 'EPUB',
      title: 'A',
      author: null,
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [bookA], // admin books
      [], // collection memberships (none)
      [], // sync_log
      [{ bookId: 'book-a', userNo: 'u-hr' }], // sync_dlq
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runUserBackfillSync('u-hr');
    expect(metrics).toEqual({ eligible: 1, backfilled: 0, skipped: 1, failed: 0 });
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(0);
  });

  it('J4. supabase upsert fails → failed=1 + sync_dlq insert', async () => {
    const bookA = {
      id: 'book-a',
      hash: 'hash-a',
      format: 'EPUB',
      title: 'A',
      author: null,
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      [bookA], // admin books
      [], // collection memberships (none)
      [], // sync_log
      [], // sync_dlq
    ]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
      upsertImpl: async () => ({ error: { message: 'upstream down' } }),
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runUserBackfillSync('u-hr');
    expect(metrics).toEqual({ eligible: 1, backfilled: 0, skipped: 0, failed: 1 });
    // sync_dlq insert happened (1 admin insert call).
    expect(stub.calls.filter((c) => c.method === 'insert').length).toBe(1);
  });

  it('J5. book has no department visibility → not eligible, not counted', async () => {
    const bookA = {
      id: 'book-a',
      hash: 'hash-a',
      format: 'EPUB',
      title: 'A',
      author: null,
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      coverKey: null,
      departments: ['ENG'], // user is HR — not visible
      description: null,
    };
    const { db } = makeDb([[bookA], [], [], []]);
    getDbMock.mockReturnValue({ db } as ReturnType<typeof getDb>);
    const { client, calls } = makeP4Supabase({
      users: [{ user_no: 'u-hr', departments: ['HR'] }],
    });
    getSupabaseAdminMock.mockReturnValue(client as ReturnType<typeof getSupabaseAdmin>);

    const metrics = await runUserBackfillSync('u-hr');
    expect(metrics).toEqual({ eligible: 0, backfilled: 0, skipped: 0, failed: 0 });
    expect(calls.books.filter((c) => c.method === 'upsert').length).toBe(0);
  });
});
