import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext, AuthUser } from '../../context.js';
import { can } from '../../auth/permissions.js';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { newId } from '../../lib/ids.js';
import { loadDiagram, snapshot, toDiagramDto, type DiagramRow } from '../diagrams/service.js';
import { dispatch } from '../integrations/service.js';

export type Status = DiagramRow['status'];

/**
 * draft -> in_review (anyone who can edit); in_review -> draft (the author withdraws or an approver
 * requests changes); in_review -> approved and approved -> draft need the approve permission.
 */
export function checkTransition(
  from: Status,
  to: Status,
  mayApprove: boolean,
): { ok: true } | { ok: false; status: 400 | 403; message: string } {
  if (from === to) return { ok: false, status: 400, message: `Already ${to.replace('_', ' ')}` };
  if (from === 'draft' && to === 'in_review') return { ok: true };
  if (from === 'in_review' && to === 'draft') return { ok: true };
  if (from === 'in_review' && to === 'approved') {
    return mayApprove
      ? { ok: true }
      : { ok: false, status: 403, message: 'Only an approver can approve a diagram' };
  }
  if (from === 'approved' && to === 'draft') {
    return mayApprove
      ? { ok: true }
      : { ok: false, status: 403, message: 'Only an approver can reopen an approved diagram' };
  }
  return {
    ok: false,
    status: 400,
    message: `A ${from.replace('_', ' ')} diagram cannot move to ${to.replace('_', ' ')}; send it for review first`,
  };
}

export const statusBody = z.object({
  to: z.enum(['draft', 'in_review', 'approved']),
  /** The version the reviewer looked at; protects against approving something that just changed. */
  version: z.number().int().positive(),
  note: z.string().trim().max(1000).optional(),
});
export const commentBody = z.object({
  body: z.string().trim().min(1).max(2000),
  nodeId: z.string().min(1).max(100).optional(),
});
export const resolveBody = z.object({ resolved: z.boolean() });

interface CommentRow {
  id: string;
  node_id: string | null;
  body: string;
  author_id: string;
  author_name: string;
  resolved: boolean;
  resolved_by_name: string | null;
  created_at: Date;
}

const toCommentDto = (c: CommentRow, me: AuthUser) => ({
  id: c.id,
  nodeId: c.node_id,
  body: c.body,
  authorName: c.author_name,
  mine: c.author_id === me.id,
  resolved: c.resolved,
  resolvedByName: c.resolved_by_name,
  createdAt: c.created_at,
});

export async function changeStatus(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  id: string,
  input: z.infer<typeof statusBody>,
): Promise<DiagramRow> {
  const from = { status: '' };
  const row = await ctx.db.tx(async (q) => {
    const current = await loadDiagram(q, user.companyId, id, true);
    from.status = current.status;
    const verdict = checkTransition(current.status, input.to, can(user.role, 'diagrams.approve'));
    if (!verdict.ok) {
      throw verdict.status === 403 ? forbidden(verdict.message) : badRequest(verdict.message);
    }
    if (input.version !== current.version) {
      throw conflict('The diagram changed since you looked at it. Review the latest version.', {
        currentVersion: current.version,
      });
    }
    const now = ctx.now();
    await q.query(
      `UPDATE diagrams SET status = $2, status_note = $3, status_by_name = $4, status_at = $5,
         approved_version = CASE WHEN $2 = 'approved' THEN $6 ELSE approved_version END
       WHERE id = $1`,
      [id, input.to, input.note || null, user.displayName, now, current.version],
    );
    const row = await loadDiagram(q, user.companyId, id);
    if (input.to === 'approved') await snapshot(ctx, q, row, 'manual', user, 'Approved');
    else if (input.to === 'in_review')
      await snapshot(ctx, q, row, 'manual', user, 'Sent for review');
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.status',
      targetType: 'diagram',
      targetId: id,
      details: {
        from: current.status,
        to: input.to,
        version: current.version,
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return row;
  });
  const change = { from: from.status, to: input.to, note: input.note || null };
  void dispatch(ctx, user.companyId, 'diagram.status_changed', user.displayName, row, change);
  if (input.to === 'approved')
    void dispatch(ctx, user.companyId, 'diagram.approved', user.displayName, row, change);
  return row;
}

export function reviewRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.post('/api/diagrams/:id/status', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const body = parse(statusBody, request.body);
    if (body.to === 'approved' && request.auth?.via === 'token') {
      if (!request.auth.scopes?.includes('diagrams.approve'))
        throw forbidden('Token lacks the required scope');
    }
    return { diagram: toDiagramDto(await changeStatus(ctx, me, id, body)) };
  });

  app.get('/api/diagrams/:id/comments', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await loadDiagram(ctx.db, me.companyId, id);
    const rows = await ctx.db.query<CommentRow>(
      `SELECT id, node_id, body, author_id, author_name, resolved, resolved_by_name, created_at
       FROM diagram_comments WHERE diagram_id = $1 AND company_id = $2 ORDER BY created_at, seq LIMIT 1000`,
      [id, me.companyId],
    );
    return { comments: rows.map((c) => toCommentDto(c, me)) };
  });

  app.post(
    '/api/diagrams/:id/comments',
    { preHandler: guard('comments.write') },
    async (request, reply) => {
      const me = companyUser(request);
      const { id } = request.params as { id: string };
      const body = parse(commentBody, request.body);
      const row = await ctx.db.tx(async (q) => {
        const diagram = await loadDiagram(q, me.companyId, id);
        if (body.nodeId) {
          const m = diagram.model;
          const known =
            m.nodes.some((n) => n.id === body.nodeId) ||
            m.edges.some((e) => e.id === body.nodeId) ||
            m.groups.some((g) => g.id === body.nodeId);
          if (!known) throw badRequest('That element is not in the diagram');
        }
        const commentId = newId();
        const created = await q.one<CommentRow>(
          `INSERT INTO diagram_comments (id, diagram_id, company_id, node_id, body, author_id, author_name, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id, node_id, body, author_id, author_name, resolved, resolved_by_name, created_at`,
          [
            commentId,
            id,
            me.companyId,
            body.nodeId ?? null,
            body.body,
            me.id,
            me.displayName,
            ctx.now(),
          ],
        );
        await audit(q, {
          companyId: me.companyId,
          user: me,
          action: 'comment.create',
          targetType: 'diagram',
          targetId: id,
          details: { commentId, ...(body.nodeId ? { nodeId: body.nodeId } : {}) },
        });
        return created as CommentRow;
      });
      void reply.code(201);
      return { comment: toCommentDto(row, me) };
    },
  );

  app.patch(
    '/api/diagrams/:id/comments/:commentId',
    { preHandler: guard('comments.write') },
    async (request) => {
      const me = companyUser(request);
      const { id, commentId } = request.params as { id: string; commentId: string };
      const { resolved } = parse(resolveBody, request.body);
      const rows = await ctx.db.query<CommentRow>(
        `UPDATE diagram_comments SET resolved = $4, resolved_by_name = $5
         WHERE id = $1 AND diagram_id = $2 AND company_id = $3
         RETURNING id, node_id, body, author_id, author_name, resolved, resolved_by_name, created_at`,
        [commentId, id, me.companyId, resolved, resolved ? me.displayName : null],
      );
      const row = rows[0];
      if (!row) throw notFound('Comment');
      return { comment: toCommentDto(row, me) };
    },
  );

  app.delete(
    '/api/diagrams/:id/comments/:commentId',
    { preHandler: guard('comments.write') },
    async (request) => {
      const me = companyUser(request);
      const { id, commentId } = request.params as { id: string; commentId: string };
      await ctx.db.tx(async (q) => {
        const c = await q.one<{ author_id: string }>(
          'SELECT author_id FROM diagram_comments WHERE id = $1 AND diagram_id = $2 AND company_id = $3',
          [commentId, id, me.companyId],
        );
        if (!c) throw notFound('Comment');
        if (c.author_id !== me.id && !can(me.role, 'users.manage'))
          throw forbidden('You can only delete your own comments');
        await q.query('DELETE FROM diagram_comments WHERE id = $1', [commentId]);
        await audit(q, {
          companyId: me.companyId,
          user: me,
          action: 'comment.delete',
          targetType: 'diagram',
          targetId: id,
          details: { commentId },
        });
      });
      return { ok: true };
    },
  );
}
