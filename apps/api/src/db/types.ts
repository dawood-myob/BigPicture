/** Minimal database abstraction so production (pg) and tests/dev (PGlite) share one code path. */
export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Returns the first row or undefined. */
  one<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  /** Runs one or more statements without parameters (used by migrations). */
  exec(sql: string): Promise<void>;
}

export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function withOne(q: Pick<Queryable, 'query'>): Queryable['one'] {
  return async (sql, params) => (await q.query(sql, params))[0] as never;
}
