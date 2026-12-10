import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import type { Db, Queryable } from './types.js';

function wrapPgClient(client: pg.Pool | pg.PoolClient): Queryable {
  const query = async <T>(sql: string, params: unknown[] = []) =>
    (await client.query(sql, params)).rows as T[];
  return {
    query,
    one: async <T>(sql: string, params?: unknown[]) => (await query<T>(sql, params))[0],
    exec: async (sql) => {
      await client.query(sql);
    },
  };
}

export function createPgDb(connectionString: string): Db {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const base = wrapPgClient(pool);
  return {
    ...base,
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapPgClient(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

type PgliteLike = Pick<PGlite, 'query' | 'exec'>;

function wrapPglite(client: PgliteLike): Queryable {
  const query = async <T>(sql: string, params: unknown[] = []) =>
    (await client.query<T>(sql, params)).rows;
  return {
    query,
    one: async <T>(sql: string, params?: unknown[]) => (await query<T>(sql, params))[0],
    exec: async (sql) => {
      await client.exec(sql);
    },
  };
}

/** In-process PostgreSQL (WASM). `dataDir` undefined keeps everything in memory. */
export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const lite = dataDir ? new PGlite(dataDir) : new PGlite();
  await lite.waitReady;
  const base = wrapPglite(lite);
  return {
    ...base,
    tx: (fn) => lite.transaction((tx) => fn(wrapPglite(tx as unknown as PgliteLike))),
    close: () => lite.close(),
  };
}
