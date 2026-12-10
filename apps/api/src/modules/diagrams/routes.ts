import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DIAGRAM_KINDS } from '@bigpicture/diagram-model';
import { audit } from '../../lib/audit.js';
import { HttpError, badRequest } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { listDiagrams, listQuery } from '../repository/organise.js';
import {
  createDiagram,
  deleteDiagram,
  loadDiagram,
  saveDiagram,
  searchCorpus,
  toDiagramDto,
} from './service.js';

export const createBody = z.object({
  title: z.string().min(1).max(300),
  kind: z.enum(DIAGRAM_KINDS).optional(),
  model: z.unknown().optional(),
  // Set when the model came from an AI conversion the user reviewed.
  origin: z.enum(['ai']).optional(),
});
export const saveBody = z.object({ model: z.unknown(), baseVersion: z.number().int().positive() });
const liveConflict = () =>
  new HttpError(
    409,
    'live_session',
    'This diagram is being edited live. Open it in the editor to make changes.',
  );
export const patchBody = z.object({
  title: z.string().min(1).max(300).optional(),
  categoryId: z.string().nullable().optional(),
});

export function diagramRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.get('/api/diagrams', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    return { diagrams: await listDiagrams(ctx, me.companyId, parse(listQuery, request.query)) };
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
    if (ctx.live?.isLive(me.companyId, id)) throw liveConflict();
    return { diagram: toDiagramDto(await saveDiagram(ctx, me, id, body)) };
  });

  app.patch('/api/diagrams/:id', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    const body = parse(patchBody, request.body);
    const current = await loadDiagram(ctx.db, me.companyId, id);
    if (body.title !== undefined && ctx.live?.isLive(me.companyId, id)) throw liveConflict();
    if (body.categoryId) {
      const cat = await ctx.db.one(
        'SELECT 1 AS x FROM categories WHERE id = $1 AND company_id = $2',
        [body.categoryId, me.companyId],
      );
      if (!cat) throw badRequest('Unknown category');
    }
    const categoryId = body.categoryId === undefined ? current.category_id : body.categoryId;
    await ctx.db.tx(async (q) => {
      // Lock the row so the title change cannot overwrite a concurrent save of the model.
      const locked = await loadDiagram(q, me.companyId, id, true);
      const title = body.title?.trim() || locked.title;
      const model = { ...locked.model, title };
      await q.query(
        `UPDATE diagrams SET title = $2, category_id = $3, model = $7::jsonb, search_text = $8,
           updated_at = $4, updated_by = $5, updated_by_name = $6 WHERE id = $1`,
        [
          id,
          title,
          categoryId,
          ctx.now(),
          me.id,
          me.displayName,
          JSON.stringify(model),
          searchCorpus(model),
        ],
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
