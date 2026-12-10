import type { FetchLike } from '@bigpicture/llm';
import type { Diagram } from '@bigpicture/diagram-model';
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

export interface LiveSessions {
  /** True while at least one person has the diagram open for live editing. */
  isLive(companyId: string, diagramId: string): boolean;
  /** Tells open sessions that the stored diagram was replaced (for example a restored version). */
  replaced(companyId: string, diagramId: string, model: Diagram): void;
  /** Stores pending edits and disconnects everyone. */
  close(): Promise<void>;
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
  /** Real-time editing sessions; set when the HTTP server is built. */
  live?: LiveSessions;
}

export type { Queryable };
