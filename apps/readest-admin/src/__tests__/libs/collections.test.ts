/**
 * Tests for `libs/collections.ts` — Epic B (B1/B2) 书单 CRUD primitives.
 *
 * Strategy: a hand-rolled chainable Drizzle mock (same shape as
 * `syncWorker.test.ts`). Every chained method returns the same object and is
 * logged so tests can assert intent without a real Postgres. The `.then`
 * thenable lets `await db.<chain>` resolve to a queued value.
 *
 * Focus: the non-trivial branches — empty-input short circuits (no DB call),
 * id-mapping helpers, and the `setBookCollections` add/remove diff.
 */
import { describe, expect, it } from 'vitest';
import type { Db } from '../../db/client';
import {
  addBooksToCollection,
  listBookIdsInCollection,
  listCollectionIdsForBook,
  removeBooksFromCollection,
  setBookCollections,
} from '../../libs/collections';

type DbCall = { method: string; args: unknown[] };

/**
 * Build a chainable stub. `resolveTo` is what `await <chain>` yields. For
 * `setBookCollections` the inner `tx` needs its own queued resolves (the
 * "current memberships" select), so we accept an array of resolves consumed
 * in call order by `.then`.
 */
function makeChainable(resolves: unknown[], calls: DbCall[]): Record<string, unknown> {
  let idx = 0;
  const obj: Record<string, unknown> = {};
  const methods = [
    'select',
    'from',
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
  obj['then'] = (onFulfilled: (v: unknown) => unknown) => {
    const value = resolves[idx] ?? [];
    idx += 1;
    return Promise.resolve(value).then(onFulfilled);
  };
  return obj;
}

describe('addBooksToCollection', () => {
  it('no-ops on an empty bookIds list (no DB call)', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable([], calls) as unknown as Db;
    const n = await addBooksToCollection(db, 'col-1', []);
    expect(n).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('inserts with onConflictDoNothing and returns inserted count', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable([[{ bookId: 'b1' }, { bookId: 'b2' }]], calls) as unknown as Db;
    const n = await addBooksToCollection(db, 'col-1', ['b1', 'b2']);
    expect(n).toBe(2);
    expect(calls.some((c) => c.method === 'insert')).toBe(true);
    expect(calls.some((c) => c.method === 'onConflictDoNothing')).toBe(true);
  });
});

describe('removeBooksFromCollection', () => {
  it('no-ops on an empty bookIds list (no DB call)', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable([], calls) as unknown as Db;
    const n = await removeBooksFromCollection(db, 'col-1', []);
    expect(n).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('deletes and returns removed count', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable([[{ bookId: 'b1' }]], calls) as unknown as Db;
    const n = await removeBooksFromCollection(db, 'col-1', ['b1']);
    expect(n).toBe(1);
    expect(calls.some((c) => c.method === 'delete')).toBe(true);
  });
});

describe('listCollectionIdsForBook / listBookIdsInCollection', () => {
  it('maps the select rows to a flat id array', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable(
      [[{ collectionId: 'c1' }, { collectionId: 'c2' }]],
      calls,
    ) as unknown as Db;
    expect(await listCollectionIdsForBook(db, 'b1')).toEqual(['c1', 'c2']);
  });

  it('maps book ids in a collection', async () => {
    const calls: DbCall[] = [];
    const db = makeChainable([[{ bookId: 'b1' }, { bookId: 'b2' }]], calls) as unknown as Db;
    expect(await listBookIdsInCollection(db, 'c1')).toEqual(['b1', 'b2']);
  });
});

describe('setBookCollections', () => {
  it('computes the add/remove diff against current membership', async () => {
    const calls: DbCall[] = [];
    // Inside the transaction: first the "current memberships" select resolves
    // to [c1, c2]; the delete + insert resolves are unused values.
    const tx = makeChainable([[{ collectionId: 'c1' }, { collectionId: 'c2' }], [], []], calls);
    const db = {
      transaction: async (fn: (t: unknown) => Promise<void>) => fn(tx),
    } as unknown as Db;

    // Desired = [c2, c3] → remove c1, add c3.
    await setBookCollections(db, 'b1', ['c2', 'c3']);

    // A delete (for c1) and an insert (for c3) both happened.
    expect(calls.some((c) => c.method === 'delete')).toBe(true);
    expect(calls.some((c) => c.method === 'insert')).toBe(true);
    expect(calls.some((c) => c.method === 'onConflictDoNothing')).toBe(true);
  });

  it('skips delete when nothing to remove and skips insert when nothing to add', async () => {
    const calls: DbCall[] = [];
    // Current = [c1]; desired = [c1] → no change.
    const tx = makeChainable([[{ collectionId: 'c1' }]], calls);
    const db = {
      transaction: async (fn: (t: unknown) => Promise<void>) => fn(tx),
    } as unknown as Db;

    await setBookCollections(db, 'b1', ['c1']);

    expect(calls.some((c) => c.method === 'delete')).toBe(false);
    expect(calls.some((c) => c.method === 'insert')).toBe(false);
  });
});
