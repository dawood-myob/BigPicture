import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AppConfig } from './config.js';
import type { AppContext } from './context.js';
import { createPgDb, createPgliteDb } from './db/connection.js';
import { migrate } from './db/migrations.js';
import type { Db } from './db/types.js';
import { ensureSuperadmin } from './auth/service.js';
import { deriveSecretKey } from './lib/crypto.js';
import { RateLimiter } from './lib/ratelimit.js';

export async function openDb(config: AppConfig): Promise<Db> {
  if (config.DATABASE_URL) return createPgDb(config.DATABASE_URL);
  if (config.NODE_ENV === 'test') return createPgliteDb();
  const dir = resolve(config.DATA_DIR, 'pglite');
  mkdirSync(dir, { recursive: true });
  return createPgliteDb(dir);
}

export async function createContext(config: AppConfig, db?: Db): Promise<AppContext> {
  const database = db ?? (await openDb(config));
  await migrate(database);
  const ctx: AppContext = {
    config,
    db: database,
    now: () => new Date(),
    secretKey: deriveSecretKey(config.BP_SECRET_KEY),
    aiLimiter: new RateLimiter(config.AI_RATE_LIMIT_PER_MIN, 60_000),
  };
  await ensureSuperadmin(ctx);
  return ctx;
}
