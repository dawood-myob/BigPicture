/* eslint-disable @typescript-eslint/no-explicit-any -- JSON response bodies in tests are intentionally loosely typed */
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { createContext } from '../src/bootstrap.js';
import { testConfig } from '../src/config.js';
import type { AppContext } from '../src/context.js';

export const PLATFORM = { username: 'admin', password: 'Platform-Secret-123' };

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  close(): Promise<void>;
}

/**
 * With TEST_DATABASE_URL set (any database on a PostgreSQL server) every test app gets its own
 * throwaway database, so the whole suite also runs against real PostgreSQL. Otherwise PGlite is used.
 */
async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> } | null> {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) return null;
  const name = `bp_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: base });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(base);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    drop: async () => {
      const c = new pg.Client({ connectionString: base });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

export async function makeApp(
  overrides: Record<string, string> = {},
  extend?: (ctx: AppContext) => void,
): Promise<TestApp> {
  const database = await createTestDatabase();
  const ctx = await createContext(
    testConfig({ ...(database ? { DATABASE_URL: database.url } : {}), ...overrides }),
  );
  extend?.(ctx);
  const app = await buildApp(ctx);
  return {
    app,
    ctx,
    close: async () => {
      await app.close();
      await ctx.db.close();
      await database?.drop();
    },
  };
}

export interface Reply<T = any> {
  status: number;
  body: T;
  headers: Record<string, unknown>;
  raw: Buffer;
}

/** A tiny HTTP client with a cookie jar and the CSRF header. */
export class Client {
  cookie = '';
  constructor(
    private readonly app: FastifyInstance,
    private readonly csrf = true,
  ) {}

  async request<T = any>(
    method: string,
    url: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Reply<T>> {
    const headers: Record<string, string> = { ...extraHeaders };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf) headers['x-requested-with'] = 'bigpicture';
    const res = await this.app.inject({
      method: method as 'GET',
      url,
      headers,
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    const set = res.headers['set-cookie'];
    const first = Array.isArray(set) ? set[0] : set;
    if (first) {
      const pair = first.split(';')[0] ?? '';
      this.cookie = pair.endsWith('=') ? '' : pair;
    }
    let parsed: unknown = res.body;
    try {
      parsed = res.body ? JSON.parse(res.body) : undefined;
    } catch {
      /* not JSON */
    }
    return { status: res.statusCode, body: parsed as T, headers: res.headers, raw: res.rawPayload };
  }

  upload<T = any>(url: string, data: Buffer, contentType: string) {
    return this.request<T>('POST', url, data, { 'content-type': contentType });
  }
  get<T = any>(url: string) {
    return this.request<T>('GET', url);
  }
  post<T = any>(url: string, body: unknown = {}) {
    return this.request<T>('POST', url, body);
  }
  put<T = any>(url: string, body: unknown) {
    return this.request<T>('PUT', url, body);
  }
  patch<T = any>(url: string, body: unknown) {
    return this.request<T>('PATCH', url, body);
  }
  delete<T = any>(url: string) {
    return this.request<T>('DELETE', url);
  }

  async login(company: string | null, username: string, password: string) {
    return this.post('/api/auth/login', { ...(company ? { company } : {}), username, password });
  }
}

/** Platform admin client with the forced password change already done. */
export async function platformClient(t: TestApp): Promise<Client> {
  const c = new Client(t.app);
  const login = await c.login(null, PLATFORM.username, PLATFORM.password);
  if (login.status !== 200) throw new Error(`platform login failed: ${JSON.stringify(login.body)}`);
  if (login.body.user.mustChangePassword) {
    const ch = await c.post('/api/auth/change-password', {
      currentPassword: PLATFORM.password,
      newPassword: 'Platform-Changed-456',
    });
    if (ch.status !== 200) throw new Error('change password failed');
  }
  return c;
}

export const PASS = 'Strong-Pass-12345';

/** Creates a company with an admin whose password change is already done and returns a logged-in client. */
export async function createCompanyWithAdmin(t: TestApp, platform: Client, slug: string) {
  const res = await platform.post('/api/platform/companies', {
    name: `Company ${slug}`,
    slug,
    adminUsername: `${slug}-owner`,
    adminPassword: PASS,
  });
  if (res.status !== 201) throw new Error(`create company failed: ${JSON.stringify(res.body)}`);
  const admin = new Client(t.app);
  await admin.login(slug, `${slug}-owner`, PASS);
  await admin.post('/api/auth/change-password', {
    currentPassword: PASS,
    newPassword: `${PASS}-x`,
  });
  return { companyId: res.body.company.id as string, admin };
}

export async function addUser(
  admin: Client,
  slug: string,
  username: string,
  role: 'editor' | 'viewer' | 'admin',
) {
  const res = await admin.post('/api/users', {
    username,
    role,
    password: PASS,
    mustChangePassword: false,
  });
  if (res.status !== 201) throw new Error(`create user failed: ${JSON.stringify(res.body)}`);
  const c = new Client(admin['app']);
  const l = await c.login(slug, username, PASS);
  if (l.status !== 200) throw new Error('login failed');
  return { id: res.body.id as string, client: c };
}
