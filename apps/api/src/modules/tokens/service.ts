import type { AppContext, AuthUser } from '../../context.js';
import { can, type Permission, type Role } from '../../auth/permissions.js';
import { audit } from '../../lib/audit.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { newId, randomToken, sha256 } from '../../lib/ids.js';

/** Scopes an API token can carry. Administration is never available to tokens. */
export const TOKEN_SCOPES = ['diagrams.read', 'diagrams.write', 'comments.write'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const TOKEN_PREFIX = 'bpt_';
const TOUCH_AFTER_MS = 60_000;

interface TokenRow {
  id: string;
  name: string;
  prefix: string;
  scopes: TokenScope[];
  expires_at: Date | null;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
  user_id: string;
  owner_name: string;
}

const toDto = (r: TokenRow, viewerId: string, now: Date) => ({
  id: r.id,
  name: r.name,
  prefix: r.prefix,
  scopes: r.scopes,
  expiresAt: r.expires_at,
  lastUsedAt: r.last_used_at,
  createdAt: r.created_at,
  ownerName: r.owner_name,
  mine: r.user_id === viewerId,
  status: r.revoked_at ? 'revoked' : r.expires_at && r.expires_at <= now ? 'expired' : 'active',
});

export async function listTokens(ctx: AppContext, me: AuthUser & { companyId: string }) {
  const rows = await ctx.db.query<TokenRow>(
    `SELECT t.id, t.name, t.prefix, t.scopes, t.expires_at, t.last_used_at, t.revoked_at,
            t.created_at, t.user_id, u.display_name AS owner_name
     FROM api_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.company_id = $1 AND ($2 OR t.user_id = $3)
     ORDER BY t.created_at DESC LIMIT 200`,
    [me.companyId, me.role === 'admin', me.id],
  );
  const now = ctx.now();
  return rows.map((r) => toDto(r, me.id, now));
}

export async function createToken(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  input: { name: string; scopes: TokenScope[]; expiresInDays: number },
) {
  const scopes = [...new Set(input.scopes)];
  if (scopes.length === 0) throw badRequest('Choose at least one scope');
  for (const scope of scopes) {
    // A token can never do more than the person who created it.
    if (!can(me.role, scope as Permission))
      throw forbidden(`Your role cannot create a token with the "${scope}" scope`);
  }
  const active = await ctx.db.one<{ n: number }>(
    `SELECT count(*)::int AS n FROM api_tokens
     WHERE company_id = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > $2)`,
    [me.companyId, ctx.now()],
  );
  if ((active?.n ?? 0) >= ctx.config.API_TOKEN_MAX_PER_COMPANY)
    throw badRequest(
      `This company already has ${ctx.config.API_TOKEN_MAX_PER_COMPANY} active API tokens. Revoke one first.`,
    );
  const secret = `${TOKEN_PREFIX}${randomToken(32)}`;
  const id = newId();
  const now = ctx.now();
  const expiresAt = new Date(now.getTime() + input.expiresInDays * 86_400_000);
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO api_tokens (id, company_id, user_id, name, token_hash, prefix, scopes, expires_at, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
      [
        id,
        me.companyId,
        me.id,
        input.name,
        sha256(secret),
        secret.slice(0, TOKEN_PREFIX.length + 4),
        JSON.stringify(scopes),
        expiresAt,
        now,
      ],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'token.create',
      targetType: 'token',
      targetId: id,
      details: { name: input.name, scopes, expiresAt: expiresAt.toISOString() },
    });
  });
  return { id, secret, expiresAt, scopes };
}

export async function revokeToken(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  tokenId: string,
) {
  await ctx.db.tx(async (q) => {
    const done = await q.query<{ name: string }>(
      `UPDATE api_tokens SET revoked_at = $4
       WHERE id = $1 AND company_id = $2 AND revoked_at IS NULL AND ($5 OR user_id = $3)
       RETURNING name`,
      [tokenId, me.companyId, me.id, ctx.now(), me.role === 'admin'],
    );
    if (done.length === 0) throw notFound('Token');
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'token.revoke',
      targetType: 'token',
      targetId: tokenId,
      details: { name: done[0]?.name },
    });
  });
}

interface AuthRow {
  token_id: string;
  scopes: TokenScope[];
  expires_at: Date | null;
  last_used_at: Date | null;
  id: string;
  company_id: string;
  username: string;
  display_name: string;
  role: Role;
  must_change_password: boolean;
  disabled: boolean;
  company_slug: string;
  company_name: string;
  company_disabled: boolean;
}

/** Resolves "Authorization: Bearer bpt_…" to the user who owns the token, limited to its scopes. */
export async function authenticateToken(ctx: AppContext, secret: string): Promise<AuthUser | null> {
  if (!secret.startsWith(TOKEN_PREFIX) || secret.length > 200) return null;
  const row = await ctx.db.one<AuthRow>(
    `SELECT t.id AS token_id, t.scopes, t.expires_at, t.last_used_at,
            u.id, u.company_id, u.username, u.display_name, u.role, u.must_change_password, u.disabled,
            c.slug AS company_slug, c.name AS company_name, c.disabled AS company_disabled
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     JOIN companies c ON c.id = t.company_id
     WHERE t.token_hash = $1 AND t.revoked_at IS NULL`,
    [sha256(secret)],
  );
  if (!row) return null;
  const now = ctx.now();
  if ((row.expires_at && row.expires_at <= now) || row.disabled || row.company_disabled)
    return null;
  if (!row.last_used_at || now.getTime() - row.last_used_at.getTime() > TOUCH_AFTER_MS) {
    await ctx.db.query('UPDATE api_tokens SET last_used_at = $2 WHERE id = $1', [
      row.token_id,
      now,
    ]);
  }
  return {
    id: row.id,
    companyId: row.company_id,
    companySlug: row.company_slug,
    companyName: row.company_name,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    mustChangePassword: row.must_change_password,
    via: 'token',
    scopes: row.scopes,
  };
}
