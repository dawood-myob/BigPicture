import type { FetchLike } from '@bigpicture/llm';
import type { AppConfig } from './config.js';
import type { JobQueue } from './lib/queue.js';
import type { RateLimiter } from './lib/ratelimit.js';
import type { ObjectStore } from './lib/storage.js';
import type { Db, Queryable } from './db/types.js';
import type { Role } from './auth/permissions.js';

export interface AuthUser {
  id: string;
  companyId: string | null;
  companySlug: string | null;
  companyName: string | null;
  username: string;
  displayName: string;
  role: Role;
  mustChangePassword: boolean;
  /** How the caller authenticated. API tokens are limited by `scopes`. */
  via: 'session' | 'token';
  scopes?: string[];
}

export interface AppContext {
  config: AppConfig;
  db: Db;
  now: () => Date;
  /** AES key for secrets at rest (provider API keys). */
  secretKey: Buffer;
  /** Limits AI calls per company. */
  aiLimiter: RateLimiter;
  /** Uploaded files (S3-compatible, local disk or memory). */
  store: ObjectStore;
  /** Background jobs (BullMQ when REDIS_URL is set, otherwise in-process). */
  queue: JobQueue;
  /** Test seam: replaces the network for AI providers. */
  llmFetch?: FetchLike;
}

export type { Queryable };
