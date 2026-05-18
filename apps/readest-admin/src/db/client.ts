import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

let cachedPool: Pool | undefined;
let cachedDb: ReturnType<typeof drizzle<typeof schema>> | undefined;

function getDatabaseUrl(): string {
  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is not set. Set it in apps/readest-admin/.env or your shell.');
  }
  return url;
}

/**
 * Lazily-constructed Postgres connection pool + Drizzle instance.
 *
 * The pool is module-scoped so all routes in this Node process reuse it. In
 * tests we instantiate per-test pools via `createTestDb` instead of touching
 * this cache, which keeps the production code path identical to the test path
 * for everything except where the pool comes from.
 */
export function getDb() {
  if (cachedDb && cachedPool) return { db: cachedDb, pool: cachedPool };
  const pool = new Pool({ connectionString: getDatabaseUrl(), max: 10 });
  const db = drizzle(pool, { schema });
  cachedPool = pool;
  cachedDb = db;
  return { db, pool };
}

export type Db = ReturnType<typeof getDb>['db'];

/**
 * Test-only helper: build a Drizzle instance against an explicit connection
 * string. Returns a tuple where `close()` shuts down the pool — keeps tests
 * from leaking PG connections.
 */
export function createDbFromUrl(connectionString: string): {
  db: ReturnType<typeof drizzle<typeof schema>>;
  pool: Pool;
  close: () => Promise<void>;
} {
  const pool = new Pool({ connectionString, max: 5 });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
