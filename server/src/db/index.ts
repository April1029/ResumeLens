// Storage. PostgreSQL through `pg` when DATABASE_URL is set; otherwise PGlite (Postgres compiled to
// WebAssembly, running in this process) in a local folder for development, or in memory for tests.
// Both speak the same SQL, so the code above this file doesn't know which one it has.
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { MIGRATIONS } from './migrations';

export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Runs fn in one transaction: all of it is saved, or none of it. */
  transaction<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite';
}

export async function openDb(opts: { url?: string; dir?: string } = {}): Promise<Db> {
  const db = opts.url ? await postgres(opts.url) : await pglite(opts.dir);
  await migrate(db);
  return db;
}

/**
 * TLS: DATABASE_SSL=true|false forces it. Otherwise local databases go without, and hosted ones try TLS
 * first and fall back to plain if the server doesn't offer it (some hosts' private networks don't).
 */
async function postgres(url: string): Promise<Db> {
  const forced = process.env.DATABASE_SSL;
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url) || /sslmode=disable/.test(url);
  const tls = forced ? forced === 'true' : !local;
  try {
    return await postgresPool(url, tls);
  } catch (e) {
    if (tls && !forced && /does not support SSL/i.test(String((e as Error).message))) return postgresPool(url, false);
    throw e;
  }
}

async function postgresPool(url: string, tls: boolean): Promise<Db> {
  // rejectUnauthorized: false because managed hosts often use certificates not in Node's store; traffic is still encrypted.
  const pool = new pg.Pool({ connectionString: url, ssl: tls ? { rejectUnauthorized: false } : undefined, max: 5 });
  try {
    await pool.query('SELECT 1');
  } catch (e) {
    await pool.end().catch(() => {});
    throw e;
  }
  const query: Query = async (sql, params) => (await pool.query(sql, params as unknown[])).rows;
  return {
    kind: 'postgres',
    query,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(async (sql, params) => (await client.query(sql, params as unknown[])).rows);
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function pglite(dir?: string): Promise<Db> {
  const db = new PGlite(dir);
  await db.waitReady;
  const query: Query = async <T,>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params)).rows;
  return {
    kind: 'pglite',
    query,
    transaction: (fn) => db.transaction((tx) => fn(async <T,>(sql: string, params?: unknown[]) => (await tx.query<T>(sql, params)).rows)),
    close: () => db.close(),
  };
}

/** Applies migrations in order, once each, recorded in schema_migrations. */
async function migrate(db: Db) {
  await db.query('CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const done = new Set((await db.query<{ version: number }>('SELECT version FROM schema_migrations')).map((r) => r.version));
  for (const [i, sql] of MIGRATIONS.entries()) {
    const version = i + 1;
    if (done.has(version)) continue;
    await db.transaction(async (q) => {
      for (const stmt of sql.split(/;\s*$/m).map((s) => s.trim()).filter(Boolean)) await q(stmt);
      await q('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    });
  }
}
