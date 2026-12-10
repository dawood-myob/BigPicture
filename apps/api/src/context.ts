import type { AppConfig } from './config.js';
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
}

export type { Queryable };
