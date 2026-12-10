import type { Diagram } from '@bigpicture/diagram-model';
import type { AppContext, AuthUser } from '../../context.js';
import { hashPassword, passwordProblem, verifyPassword } from '../../auth/password.js';
import { audit } from '../../lib/audit.js';
import { decryptSecret, encryptSecret } from '../../lib/crypto.js';
import { HttpError, badRequest, notFound } from '../../lib/errors.js';
import { newId, randomToken, sha256 } from '../../lib/ids.js';
import { loadDiagram } from '../diagrams/service.js';

export type ShareAccess = 'public' | 'password';

const MAX_LINKS_PER_DIAGRAM = 20;

interface ShareRow {
  id: string;
  company_id: string;
  diagram_id: string;
  token_enc: string;
  access: ShareAccess;
  password_hash: string | null;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_by_name: string | null;
  view_count: number;
  last_viewed_at: Date | null;
  created_at: Date;
}

const context = (companyId: string, diagramId: string) => `share:${companyId}:${diagramId}`;

const toDto = (ctx: AppContext, r: ShareRow) => ({
  id: r.id,
  access: r.access,
  token: decryptSecret(ctx.secretKey, r.token_enc, context(r.company_id, r.diagram_id)),
  expiresAt: r.expires_at,
  createdByName: r.created_by_name,
  createdAt: r.created_at,
  viewCount: r.view_count,
  lastViewedAt: r.last_viewed_at,
  status: r.revoked_at
    ? 'revoked'
    : r.expires_at && r.expires_at <= ctx.now()
      ? 'expired'
      : 'active',
});

export async function listShares(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  diagramId: string,
) {
  await loadDiagram(ctx.db, me.companyId, diagramId);
  const rows = await ctx.db.query<ShareRow>(
    `SELECT * FROM share_links WHERE diagram_id = $1 AND company_id = $2
     ORDER BY created_at DESC LIMIT 100`,
    [diagramId, me.companyId],
  );
  return rows.map((r) => toDto(ctx, r));
}

export async function createShare(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  diagramId: string,
  input: { access: ShareAccess; password?: string | undefined; expiresInDays?: number | undefined },
) {
  const diagram = await loadDiagram(ctx.db, me.companyId, diagramId);
  let passwordHash: string | null = null;
  if (input.access === 'password') {
    if (!input.password) throw badRequest('A password is required for a protected link');
    const problem = passwordProblem(input.password);
    if (problem) throw badRequest(problem);
    passwordHash = await hashPassword(input.password);
  } else if (input.password) {
    throw badRequest('A public link has no password');
  }
  const active = await ctx.db.one<{ n: number }>(
    'SELECT count(*)::int AS n FROM share_links WHERE diagram_id = $1 AND revoked_at IS NULL',
    [diagramId],
  );
  if ((active?.n ?? 0) >= MAX_LINKS_PER_DIAGRAM)
    throw badRequest(`A diagram can have at most ${MAX_LINKS_PER_DIAGRAM} active links`);
  const token = randomToken(32);
  const id = newId();
  const now = ctx.now();
  const expiresAt = input.expiresInDays
    ? new Date(now.getTime() + input.expiresInDays * 86_400_000)
    : null;
  await ctx.db.tx(async (q) => {
    await q.query(
      `INSERT INTO share_links (id, company_id, diagram_id, token_hash, token_enc, access, password_hash,
                                expires_at, created_by_name, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        id,
        me.companyId,
        diagramId,
        sha256(token),
        encryptSecret(ctx.secretKey, token, context(me.companyId, diagramId)),
        input.access,
        passwordHash,
        expiresAt,
        me.displayName,
        now,
      ],
    );
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'share.create',
      targetType: 'diagram',
      targetId: diagramId,
      details: {
        title: diagram.title,
        access: input.access,
        expiresAt: expiresAt?.toISOString() ?? null,
      },
    });
  });
  const row = await ctx.db.one<ShareRow>('SELECT * FROM share_links WHERE id = $1', [id]);
  if (!row) throw notFound('Link');
  return toDto(ctx, row);
}

export async function revokeShare(
  ctx: AppContext,
  me: AuthUser & { companyId: string },
  diagramId: string,
  shareId: string,
) {
  await ctx.db.tx(async (q) => {
    const done = await q.query(
      `UPDATE share_links SET revoked_at = $4
       WHERE id = $1 AND diagram_id = $2 AND company_id = $3 AND revoked_at IS NULL RETURNING id`,
      [shareId, diagramId, me.companyId, ctx.now()],
    );
    if (done.length === 0) throw notFound('Link');
    await audit(q, {
      companyId: me.companyId,
      user: me,
      action: 'share.revoke',
      targetType: 'diagram',
      targetId: diagramId,
      details: { shareId },
    });
  });
}

/** What a visitor with a link may see: the diagram itself, nothing about people or review notes. */
export async function openShare(ctx: AppContext, token: string, password: string | undefined) {
  if (token.length < 20 || token.length > 100) throw notFound('Link');
  const link = await ctx.db.one<ShareRow>(
    'SELECT * FROM share_links WHERE token_hash = $1 AND revoked_at IS NULL',
    [sha256(token)],
  );
  const now = ctx.now();
  if (!link || (link.expires_at && link.expires_at <= now)) throw notFound('Link');
  if (link.access === 'password') {
    if (!password)
      throw new HttpError(401, 'password_required', 'This link needs a password', {
        access: 'password',
      });
    if (!link.password_hash || !(await verifyPassword(password, link.password_hash)))
      throw new HttpError(401, 'wrong_password', 'That password is not correct');
  }
  const diagram = await ctx.db.one<{
    title: string;
    kind: string;
    model: Diagram;
    updated_at: Date;
  }>('SELECT title, kind, model, updated_at FROM diagrams WHERE id = $1', [link.diagram_id]);
  if (!diagram) throw notFound('Link');
  await ctx.db.query(
    'UPDATE share_links SET view_count = view_count + 1, last_viewed_at = $2 WHERE id = $1',
    [link.id, now],
  );
  return {
    shareId: link.id,
    companyId: link.company_id,
    diagramId: link.diagram_id,
    access: link.access,
    diagram: {
      title: diagram.title,
      kind: diagram.kind,
      updatedAt: diagram.updated_at,
      model: { ...diagram.model, ambiguities: [] },
    },
  };
}

/** Failure bookkeeping uses the link's hash so unknown tokens cost nothing to track. */
export const shareKey = (token: string) => sha256(token).slice(0, 16);
