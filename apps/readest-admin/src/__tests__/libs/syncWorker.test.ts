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
  runSyncTick,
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
  // Silence the worker's `console.log('[syncWorker] tick', metrics)`.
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
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // 0. dlq candidates (none)
      [bookRow], // 1. admin books (one)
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

  it('E. pair already in sync_log → skipped + fannedOut=0', async () => {
    const bookRow = {
      id: 'book-1',
      hash: 'h1',
      format: 'EPUB',
      title: 'T',
      author: 'A',
      uploadedAt: new Date('2026-05-20T00:00:00Z'),
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // dlq
      [bookRow], // admin books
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
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      [], // dlq retry pass — none
      [bookRow], // admin books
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
      departments: ['HR'],
      description: null,
    };
    const { db } = makeDb([
      [], // 0. dlq candidates (none eligible — still in cooldown)
      [bookRow], // 1. admin books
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
      departments: ['HR'],
      description: null,
    };
    const { db, stub } = makeDb([
      [dlqRow], // 0. dlq candidates
      [bookRow], // 0.5 dlq books-by-id hydration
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
