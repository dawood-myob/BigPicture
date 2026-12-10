import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { describeChanges, diffDiagrams, type Diagram } from '@bigpicture/diagram-model';
import type { AppContext, AuthUser } from '../../context.js';
import type { Queryable } from '../../db/types.js';
import { audit } from '../../lib/audit.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  loadDiagram,
  searchCorpus,
  snapshot,
  toDiagramDto,
  validateModel,
  type DiagramRow,
} from '../diagrams/service.js';

interface VersionRow {
  version: number;
  label: string | null;
  kind: string;
  author_name: string | null;
  created_at: Date;
}

const versionParam = z.coerce.number().int().positive();
export const labelBody = z.object({ label: z.string().trim().min(1).max(120) });
const diffQuery = z.object({ to: z.string().max(20).optional() });
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z
    .string()
    .regex(/^\d{1,18}$/)
    .optional(),
  action: z.string().max(60).optional(),
  user: z.string().max(100).optional(),
});

async function modelOf(
  q: Queryable,
  row: DiagramRow,
  version: number,
): Promise<{ model: Diagram; meta: VersionRow }> {
  if (version === row.version) {
    const stored = await q.one<VersionRow>(
      'SELECT version, label, kind, author_name, created_at FROM diagram_versions WHERE diagram_id = $1 AND version = $2',
      [row.id, version],
    );
    return {
      model: row.model,
      meta: stored ?? {
        version,
        label: null,
        kind: 'auto',
        author_name: row.updated_by_name,
        created_at: row.updated_at,
      },
    };
  }
  const found = await q.one<VersionRow & { model: Diagram }>(
    'SELECT version, label, kind, author_name, created_at, model FROM diagram_versions WHERE diagram_id = $1 AND version = $2 AND company_id = $3',
    [row.id, version, row.company_id],
  );
  if (!found) throw notFound('Version');
  return { model: found.model, meta: found };
}

const toVersionDto = (v: VersionRow, current: number, approved: number | null) => ({
  version: v.version,
  label: v.label,
  kind: v.kind,
  authorName: v.author_name,
  createdAt: v.created_at,
  isCurrent: v.version === current,
  approved: v.version === approved,
});

export async function restoreVersion(
  ctx: AppContext,
  user: AuthUser & { companyId: string },
  diagramId: string,
  version: number,
): Promise<DiagramRow> {
  return ctx.db.tx(async (q) => {
    const current = await loadDiagram(q, user.companyId, diagramId, true);
    if (version === current.version) throw badRequest('That is already the current version');
    const { model: old } = await modelOf(q, current, version);
    const model = validateModel(old);
    // Keep the state being replaced reachable, unless it already has a snapshot.
    const kept = await q.one(
      'SELECT 1 AS x FROM diagram_versions WHERE diagram_id = $1 AND version = $2',
      [diagramId, current.version],
    );
    if (!kept) {
      await snapshot(ctx, q, current, 'auto', null, `Before restoring version ${version}`);
    }
    const next = current.version + 1;
    await q.query(
      `UPDATE diagrams SET model = $2, title = $3, kind = $4, version = $5, updated_at = $6, updated_by = $7,
         updated_by_name = $8, search_text = $9, status = 'draft', status_note = NULL, status_by_name = NULL, status_at = NULL
       WHERE id = $1`,
      [
        diagramId,
        JSON.stringify(model),
        model.title,
        model.kind,
        next,
        ctx.now(),
        user.id,
        user.displayName,
        searchCorpus(model),
      ],
    );
    const row = await loadDiagram(q, user.companyId, diagramId);
    await snapshot(ctx, q, row, 'restore', user, `Restored from version ${version}`);
    await audit(q, {
      companyId: user.companyId,
      user,
      action: 'diagram.restore',
      targetType: 'diagram',
      targetId: diagramId,
      details: { from: version, version: next },
    });
    return row;
  });
}

export function versionRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.get('/api/diagrams/:id/versions', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const row = await loadDiagram(ctx.db, me.companyId, id);
    const rows = await ctx.db.query<VersionRow>(
      `SELECT version, label, kind, author_name, created_at FROM diagram_versions
       WHERE diagram_id = $1 AND company_id = $2 ORDER BY version DESC LIMIT 500`,
      [id, me.companyId],
    );
    const list = rows.some((r) => r.version === row.version)
      ? rows
      : [
          {
            version: row.version,
            label: null,
            kind: 'auto',
            author_name: row.updated_by_name,
            created_at: row.updated_at,
          },
          ...rows,
        ];
    return {
      current: row.version,
      versions: list.map((v) => toVersionDto(v, row.version, row.approved_version)),
    };
  });

  app.get(
    '/api/diagrams/:id/versions/:version',
    { preHandler: guard('diagrams.read') },
    async (request) => {
      const me = companyUser(request);
      const params = request.params as { id: string; version: string };
      const version = parse(versionParam, params.version);
      const row = await loadDiagram(ctx.db, me.companyId, params.id);
      const { model, meta } = await modelOf(ctx.db, row, version);
      return { version: { ...toVersionDto(meta, row.version, row.approved_version), model } };
    },
  );

  app.get(
    '/api/diagrams/:id/versions/:version/diff',
    { preHandler: guard('diagrams.read') },
    async (request) => {
      const me = companyUser(request);
      const params = request.params as { id: string; version: string };
      const from = parse(versionParam, params.version);
      const query = parse(diffQuery, request.query);
      const row = await loadDiagram(ctx.db, me.companyId, params.id);
      const to = !query.to || query.to === 'current' ? row.version : parse(versionParam, query.to);
      const [a, b] = await Promise.all([modelOf(ctx.db, row, from), modelOf(ctx.db, row, to)]);
      const summary = diffDiagrams(a.model, b.model);
      return { from, to, isEmpty: summary.isEmpty, changes: describeChanges(a.model, b.model) };
    },
  );

  app.post(
    '/api/diagrams/:id/versions',
    { preHandler: guard('diagrams.write') },
    async (request, reply) => {
      const me = companyUser(request);
      const { id } = request.params as { id: string };
      const { label } = parse(labelBody, request.body);
      const row = await ctx.db.tx(async (q) => {
        const current = await loadDiagram(q, me.companyId, id, true);
        await snapshot(ctx, q, current, 'manual', me, label);
        await audit(q, {
          companyId: me.companyId,
          user: me,
          action: 'diagram.version',
          targetType: 'diagram',
          targetId: id,
          details: { version: current.version, label },
        });
        return current;
      });
      void reply.code(201);
      return { version: row.version, label };
    },
  );

  app.post(
    '/api/diagrams/:id/versions/:version/restore',
    { preHandler: guard('diagrams.write') },
    async (request) => {
      const me = companyUser(request);
      const params = request.params as { id: string; version: string };
      const version = parse(versionParam, params.version);
      const row = await restoreVersion(ctx, me, params.id, version);
      ctx.live?.replaced(me.companyId, row.id, row.model);
      return { diagram: toDiagramDto(row) };
    },
  );

  const entries = async (
    me: { companyId: string },
    filter: z.infer<typeof auditQuery>,
    target?: string,
  ) => {
    const params: unknown[] = [me.companyId];
    const where = ['company_id = $1'];
    const add = (v: unknown) => {
      params.push(v);
      return `$${params.length}`;
    };
    if (target) where.push(`target_type = 'diagram' AND target_id = ${add(target)}`);
    if (filter.before) where.push(`id < ${add(filter.before)}::bigint`);
    if (filter.action) where.push(`action LIKE ${add(`${filter.action.replace(/[\\%_]/g, '')}%`)}`);
    if (filter.user) where.push(`lower(user_name) = lower(${add(filter.user)})`);
    const limit = add(filter.limit + 1);
    const rows = await ctx.db.query<{
      id: string;
      user_name: string | null;
      action: string;
      target_type: string | null;
      target_id: string | null;
      details: unknown;
      created_at: Date;
    }>(
      `SELECT id::text AS id, user_name, action, target_type, target_id, details, created_at FROM audit_log
       WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT ${limit}`,
      params,
    );
    const page = rows.slice(0, filter.limit);
    return {
      entries: page.map((r) => ({
        id: r.id,
        userName: r.user_name,
        action: r.action,
        targetType: r.target_type,
        targetId: r.target_id,
        details: r.details,
        createdAt: r.created_at,
      })),
      next: rows.length > filter.limit ? (page[page.length - 1]?.id ?? null) : null,
    };
  };

  app.get('/api/diagrams/:id/audit', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await loadDiagram(ctx.db, me.companyId, id);
    return entries(me, parse(auditQuery, request.query), id);
  });

  app.get('/api/audit', { preHandler: guard('settings.manage') }, async (request) => {
    const me = companyUser(request);
    return entries(me, parse(auditQuery, request.query));
  });
}
