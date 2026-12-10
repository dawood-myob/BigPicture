import type { AppContext, AuthUser } from '../context.js';
import type { Queryable } from '../db/types.js';
import { audit } from '../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js';
import { newId, randomToken, sha256, slugify } from '../lib/ids.js';
import { hashPassword, passwordProblem, verifyPassword } from './password.js';
import type { Role } from './permissions.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const SESSION_IDLE_HOURS = 12;
const SESSION_MAX_DAYS = 7;
const TOUCH_AFTER_MS = 5 * 60 * 1000;

// Used to keep login timing similar when the account does not exist.
let dummyHash: Promise<string> | undefined;

interface UserRow {
  id: string;
  company_id: string | null;
  username: string;
  display_name: string;
  role: Role;
  password_hash: string;
  must_change_password: boolean;
  disabled: boolean;
  failed_logins: number;
  locked_until: Date | null;
  link_group: string | null;
  company_slug: string | null;
  company_name: string | null;
  company_disabled: boolean | null;
}

const USER_SELECT = `
  SELECT u.id, u.company_id, u.username, u.display_name, u.role, u.password_hash, u.must_change_password,
         u.disabled, u.failed_logins, u.locked_until, u.link_group,
         c.slug AS company_slug, c.name AS company_name, c.disabled AS company_disabled
  FROM users u LEFT JOIN companies c ON c.id = u.company_id`;

export const toAuthUser = (r: UserRow): AuthUser => ({
  id: r.id,
  companyId: r.company_id,
  companySlug: r.company_slug,
  companyName: r.company_name,
  username: r.username,
  displayName: r.display_name,
  role: r.role,
  mustChangePassword: r.must_change_password,
  via: 'session',
});

const usernameKey = (u: string) => u.trim().toLowerCase();
// Email addresses are common usernames, so '@' and '+' are allowed alongside the usual characters.
const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{2,99}$/;

export async function findCompanyBySlug(q: Queryable, slug: string) {
  return q.one<{ id: string; name: string; slug: string; disabled: boolean }>(
    'SELECT id, name, slug, disabled FROM companies WHERE slug = $1',
    [slug.trim().toLowerCase()],
  );
}

export async function createCompany(
  ctx: AppContext,
  input: { name: string; slug?: string },
  actor?: AuthUser,
) {
  const name = input.name.trim();
  if (!name) throw badRequest('Company name is required');
  const slug = slugify(input.slug ?? name);
  if (slug.length < 2)
    throw badRequest('Company slug must be at least 2 characters (letters, numbers, dashes)');
  if (await findCompanyBySlug(ctx.db, slug))
    throw conflict('A company with that slug already exists');
  const id = newId();
  await ctx.db.tx(async (q) => {
    await q.query('INSERT INTO companies (id, name, slug) VALUES ($1, $2, $3)', [id, name, slug]);
    await audit(q, {
      companyId: id,
      user: actor ?? null,
      action: 'company.create',
      targetType: 'company',
      targetId: id,
      details: { slug },
    });
  });
  return { id, name, slug, disabled: false };
}

export interface CreateUserInput {
  companyId: string | null;
  username: string;
  displayName?: string | undefined;
  role: Role;
  password: string;
  mustChangePassword?: boolean | undefined;
}

export async function createUser(ctx: AppContext, input: CreateUserInput, actor?: AuthUser) {
  const username = input.username.trim();
  if (!USERNAME_RE.test(username)) {
    throw badRequest(
      'Username must be 3-100 characters: letters, numbers, and . _ - @ + (an email address works)',
    );
  }
  const problem = passwordProblem(input.password, username);
  if (problem) throw badRequest(problem);
  if (input.role === 'superadmin' ? input.companyId !== null : input.companyId === null) {
    throw badRequest('Only platform administrators have no company');
  }
  const existing = await ctx.db.one(
    "SELECT 1 AS x FROM users WHERE COALESCE(company_id, '') = $1 AND username_key = $2",
    [input.companyId ?? '', usernameKey(username)],
  );
  if (existing) throw conflict('That username is already taken');
  const id = newId();
  const hash = await hashPassword(input.password);
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO users (id, company_id, username, username_key, display_name, role, password_hash, must_change_password)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        id,
        input.companyId,
        username,
        usernameKey(username),
        input.displayName?.trim() || username,
        input.role,
        hash,
        input.mustChangePassword ?? false,
      ],
    );
    await audit(q, {
      companyId: input.companyId,
      user: actor ?? null,
      action: 'user.create',
      targetType: 'user',
      targetId: id,
      details: { username, role: input.role },
    });
  });
  return id;
}

/** Creates the bootstrap platform administrator once. */
export async function ensureSuperadmin(ctx: AppContext): Promise<void> {
  const existing = await ctx.db.one("SELECT 1 AS x FROM users WHERE role = 'superadmin'");
  if (existing) return;
  const password = ctx.config.ADMIN_PASSWORD ?? 'ChangeMe-Now-123';
  await createUser(ctx, {
    companyId: null,
    username: ctx.config.ADMIN_USERNAME,
    displayName: 'Platform Administrator',
    role: 'superadmin',
    password,
    mustChangePassword: true,
  });
}

export class AuthError extends Error {
  constructor(
    public readonly kind: 'invalid' | 'locked',
    message: string,
  ) {
    super(message);
  }
}

/** Verifies credentials with lockout. Company slug is null for the platform administrator. */
export async function authenticate(
  ctx: AppContext,
  companySlug: string | null,
  username: string,
  password: string,
): Promise<AuthUser> {
  const invalid = new AuthError('invalid', 'Invalid company, username or password');
  let row: UserRow | undefined;
  if (companySlug) {
    row = await ctx.db.one<UserRow>(`${USER_SELECT} WHERE c.slug = $1 AND u.username_key = $2`, [
      companySlug.trim().toLowerCase(),
      usernameKey(username),
    ]);
  } else {
    row = await ctx.db.one<UserRow>(
      `${USER_SELECT} WHERE u.company_id IS NULL AND u.username_key = $1`,
      [usernameKey(username)],
    );
  }
  if (!row) {
    dummyHash ??= hashPassword('dummy-password-for-timing');
    await verifyPassword(password, await dummyHash);
    throw invalid;
  }
  if (row.locked_until && row.locked_until > ctx.now()) {
    throw new AuthError(
      'locked',
      'Account temporarily locked after too many failed attempts. Try again later.',
    );
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok) {
    const failed = row.failed_logins + 1;
    if (failed >= MAX_FAILED_LOGINS) {
      await ctx.db.query('UPDATE users SET failed_logins = 0, locked_until = $2 WHERE id = $1', [
        row.id,
        new Date(ctx.now().getTime() + LOCK_MINUTES * 60_000),
      ]);
    } else {
      await ctx.db.query('UPDATE users SET failed_logins = $2 WHERE id = $1', [row.id, failed]);
    }
    throw invalid;
  }
  if (row.disabled || row.company_disabled) throw invalid;
  if (row.failed_logins || row.locked_until) {
    await ctx.db.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [
      row.id,
    ]);
  }
  return toAuthUser(row);
}

// ---------------------------------------------------------------- sessions

export async function createSession(
  ctx: AppContext,
  userId: string,
  ip?: string,
  userAgent?: string,
): Promise<string> {
  const token = randomToken(32);
  await ctx.db.query(
    'INSERT INTO sessions (id, user_id, expires_at, ip, user_agent) VALUES ($1,$2,$3,$4,$5)',
    [
      sha256(token),
      userId,
      new Date(ctx.now().getTime() + SESSION_IDLE_HOURS * 3_600_000),
      ip ?? null,
      userAgent?.slice(0, 300) ?? null,
    ],
  );
  return token;
}

export async function loadSession(ctx: AppContext, token: string): Promise<AuthUser | null> {
  const id = sha256(token);
  const row = await ctx.db.one<UserRow & { s_created: Date; s_seen: Date; s_expires: Date }>(
    `SELECT u.id, u.company_id, u.username, u.display_name, u.role, u.password_hash, u.must_change_password,
            u.disabled, u.failed_logins, u.locked_until, u.link_group,
            c.slug AS company_slug, c.name AS company_name, c.disabled AS company_disabled,
            s.created_at AS s_created, s.last_seen_at AS s_seen, s.expires_at AS s_expires
     FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN companies c ON c.id = u.company_id
     WHERE s.id = $1`,
    [id],
  );
  if (!row) return null;
  const now = ctx.now();
  const absoluteLimit = new Date(row.s_created.getTime() + SESSION_MAX_DAYS * 86_400_000);
  if (row.s_expires <= now || absoluteLimit <= now || row.disabled || row.company_disabled) {
    await ctx.db.query('DELETE FROM sessions WHERE id = $1', [id]);
    return null;
  }
  if (now.getTime() - row.s_seen.getTime() > TOUCH_AFTER_MS) {
    await ctx.db.query('UPDATE sessions SET last_seen_at = $2, expires_at = $3 WHERE id = $1', [
      id,
      now,
      new Date(Math.min(absoluteLimit.getTime(), now.getTime() + SESSION_IDLE_HOURS * 3_600_000)),
    ]);
  }
  return toAuthUser(row);
}

export async function destroySession(ctx: AppContext, token: string): Promise<void> {
  await ctx.db.query('DELETE FROM sessions WHERE id = $1', [sha256(token)]);
}

export async function destroyUserSessions(q: Queryable, userId: string): Promise<void> {
  await q.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

// ---------------------------------------------------------------- passwords

export async function changePassword(
  ctx: AppContext,
  userId: string,
  currentPassword: string | null,
  newPassword: string,
  opts: { mustChange?: boolean; actor?: AuthUser; keepSessionId?: string } = {},
): Promise<void> {
  const row = await ctx.db.one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [userId]);
  if (!row) throw notFound('User');
  if (currentPassword !== null && !(await verifyPassword(currentPassword, row.password_hash))) {
    throw badRequest('Current password is incorrect');
  }
  const problem = passwordProblem(newPassword, row.username);
  if (problem) throw badRequest(problem);
  const hash = await hashPassword(newPassword);
  await ctx.db.tx(async (q) => {
    await q.query(
      'UPDATE users SET password_hash = $2, must_change_password = $3, failed_logins = 0, locked_until = NULL WHERE id = $1',
      [userId, hash, opts.mustChange ?? false],
    );
    if (opts.keepSessionId) {
      await q.query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [
        userId,
        opts.keepSessionId,
      ]);
    } else {
      await destroyUserSessions(q, userId);
    }
    // A company must control access to its own workspace: an admin reset breaks account links.
    if (opts.actor && opts.actor.id !== userId) {
      await q.query('UPDATE users SET link_group = NULL WHERE id = $1', [userId]);
    }
    await audit(q, {
      companyId: row.company_id,
      user: opts.actor ?? { id: row.id, displayName: row.display_name },
      action:
        opts.actor && opts.actor.id !== userId ? 'user.password_reset' : 'user.password_change',
      targetType: 'user',
      targetId: userId,
    });
  });
}

// ---------------------------------------------------------------- linked accounts

export interface LinkedAccount {
  userId: string;
  companyName: string;
  companySlug: string;
  role: Role;
  username: string;
  current: boolean;
}

export async function listLinked(ctx: AppContext, user: AuthUser): Promise<LinkedAccount[]> {
  const me = await ctx.db.one<{ link_group: string | null }>(
    'SELECT link_group FROM users WHERE id = $1',
    [user.id],
  );
  const rows = me?.link_group
    ? await ctx.db.query<UserRow>(
        `${USER_SELECT} WHERE u.link_group = $1 AND u.disabled = FALSE AND COALESCE(c.disabled, FALSE) = FALSE ORDER BY c.name`,
        [me.link_group],
      )
    : [];
  return rows.map((r) => ({
    userId: r.id,
    companyName: r.company_name ?? '',
    companySlug: r.company_slug ?? '',
    role: r.role,
    username: r.username,
    current: r.id === user.id,
  }));
}

/** Links two accounts of the same person (one per company). Never links platform administrators. */
export async function linkAccounts(
  ctx: AppContext,
  aId: string,
  bId: string,
  actor?: AuthUser,
): Promise<void> {
  if (aId === bId) throw badRequest('Cannot link an account to itself');
  const [a, b] = await Promise.all([
    ctx.db.one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [aId]),
    ctx.db.one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [bId]),
  ]);
  if (!a || !b) throw notFound('Account');
  if (!a.company_id || !b.company_id) throw badRequest('Platform administrators cannot be linked');
  if (a.company_id === b.company_id)
    throw badRequest('A person can have only one account per company');
  const group = a.link_group ?? b.link_group ?? newId();
  await ctx.db.tx(async (q) => {
    const members = await q.query<{ id: string; company_id: string }>(
      'SELECT id, company_id FROM users WHERE link_group IN ($1, $2) OR id IN ($3, $4)',
      [a.link_group ?? '', b.link_group ?? '', aId, bId],
    );
    const companies = new Set<string>();
    for (const m of members) {
      if (companies.has(m.company_id))
        throw conflict('The accounts would put two accounts of one company in the same group');
      companies.add(m.company_id);
    }
    await q.query('UPDATE users SET link_group = $1 WHERE id = ANY($2::text[])', [
      group,
      members.map((m) => m.id),
    ]);
    await audit(q, {
      companyId: a.company_id,
      user: actor ?? null,
      action: 'user.link',
      targetType: 'user',
      targetId: aId,
      details: { with: bId },
    });
  });
}

export async function unlinkAccount(q: Queryable, userId: string): Promise<void> {
  const row = await q.one<{ link_group: string | null }>(
    'SELECT link_group FROM users WHERE id = $1',
    [userId],
  );
  await q.query('UPDATE users SET link_group = NULL WHERE id = $1', [userId]);
  if (row?.link_group) {
    // A group with a single member is meaningless.
    await q.query(
      `UPDATE users SET link_group = NULL WHERE link_group = $1 AND (SELECT count(*) FROM users WHERE link_group = $1) < 2`,
      [row.link_group],
    );
  }
}

/** Target of a switch must be linked to the current account and active. */
export async function loadSwitchTarget(
  ctx: AppContext,
  current: AuthUser,
  targetUserId: string,
): Promise<AuthUser> {
  const linked = await listLinked(ctx, current);
  if (!linked.some((l) => l.userId === targetUserId && !l.current))
    throw forbidden('That account is not linked to yours');
  const row = await ctx.db.one<UserRow>(`${USER_SELECT} WHERE u.id = $1`, [targetUserId]);
  if (!row || row.disabled || row.company_disabled)
    throw forbidden('That account is not available');
  return toAuthUser(row);
}
