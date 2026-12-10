import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DIAGRAM_KINDS } from '@bigpicture/diagram-model';
import { audit } from '../../lib/audit.js';
import { badRequest } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  createDiagram,
  deleteDiagram,
  loadDiagram,
  saveDiagram,
  toDiagramDto,
  type DiagramRow,
} from './service.js';

const createBody = z.object({
  title: z.string().min(1).max(300),
  kind: z.enum(DIAGRAM_KINDS).optional(),
  model: z.unknown().optional(),
  // Set when the model came from an AI conversion the user reviewed.
  origin: z.enum(['ai']).optional(),
});
const saveBody = z.object({ model: z.unknown(), baseVersion: z.number().int().positive() });
const patchBody = z.object({
  title: z.string().min(1).max(300).optional(),
  categoryId: z.string().nullable().optional(),
});

export function diagramRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.get('/api/diagrams', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const rows = await ctx.db.query<Omit<DiagramRow, 'model'> & { node_count: number }>(
      `SELECT id, company_id, title, kind, status, category_id, version, created_by_name, updated_by_name, created_at, updated_at,
              jsonb_array_length(model->'nodes') AS node_count
       FROM diagrams WHERE company_id = $1 ORDER BY updated_at DESC LIMIT 500`,
      [me.companyId],
    );
    return {
      diagrams: rows.map((r) => ({
        id: r.id,
        title: r.title,
        kind: r.kind,
        status: r.status,
        categoryId: r.category_id,
        version: r.version,
        nodeCount: r.node_count,
        updatedByName: r.updated_by_name,
        updatedAt: r.updated_at,
      })),
    };
  });

  app.post('/api/diagrams', { preHandler: guard('diagrams.write') }, async (request, reply) => {
    const me = companyUser(request);
    const body = parse(createBody, request.body);
    const row = await createDiagram(ctx, me, {
      title: body.title,
      ...(body.kind ? { kind: body.kind } : {}),
      ...(body.model ? { model: body.model } : {}),
      ...(body.origin === 'ai'
        ? { versionKind: 'ai' as const, label: 'Created from an AI conversion' }
        : {}),
    });
    void reply.code(201);
    return { diagram: toDiagramDto(row) };
  });

  app.get('/api/diagrams/:id', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    return { diagram: toDiagramDto(await loadDiagram(ctx.db, me.companyId, id)) };
  });

  app.put('/api/diagrams/:id', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const body = parse(saveBody, request.body);
    return { diagram: toDiagramDto(await saveDiagram(ctx, me, id, body)) };
  });

  app.patch('/api/diagrams/:id', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const body = parse(patchBody, request.body);
    const current = await loadDiagram(ctx.db, me.companyId, id);
    if (body.categoryId) {
      const cat = await ctx.db.one(
        'SELECT 1 AS x FROM categories WHERE id = $1 AND company_id = $2',
        [body.categoryId, me.companyId],
      );
      if (!cat) throw badRequest('Unknown category');
    }
    const title = body.title?.trim() ?? current.title;
    const categoryId = body.categoryId === undefined ? current.category_id : body.categoryId;
    await ctx.db.tx(async (q) => {
      await q.query(
        `UPDATE diagrams SET title = $2, category_id = $3, model = jsonb_set(model, '{title}', to_jsonb($2::text)),
           updated_at = $4, updated_by = $5, updated_by_name = $6 WHERE id = $1`,
        [id, title, categoryId, ctx.now(), me.id, me.displayName],
      );
      await audit(q, {
        companyId: me.companyId,
        user: me,
        action: 'diagram.meta',
        targetType: 'diagram',
        targetId: id,
        details: { ...body },
      });
    });
    return { diagram: toDiagramDto(await loadDiagram(ctx.db, me.companyId, id)) };
  });

  app.delete('/api/diagrams/:id', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await deleteDiagram(ctx, me, id);
    return { ok: true };
  });
}
