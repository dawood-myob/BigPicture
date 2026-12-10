import type { FastifyInstance } from 'fastify';
import { audit } from '../../lib/audit.js';
import { badRequest } from '../../lib/errors.js';
import { slugify } from '../../lib/ids.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  artefactFile,
  deleteArtefact,
  generateArtefact,
  generateBody,
  getArtefact,
  listArtefacts,
  listQuery,
  toArtefactDto,
} from './service.js';

export function deriveRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const limit = {
    config: {
      rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 10, timeWindow: '1 minute' },
    },
  };

  app.get(
    '/api/diagrams/:id/artefacts',
    { preHandler: guard('diagrams.read') },
    async (request) => {
      const { id } = request.params as { id: string };
      const query = parse(listQuery, request.query ?? {});
      return listArtefacts(ctx, companyUser(request), id, query.kind);
    },
  );

  app.post(
    '/api/diagrams/:id/artefacts',
    { preHandler: guard('diagrams.write'), ...limit },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = parse(generateBody, request.body);
      const artefact = await generateArtefact(ctx, companyUser(request), id, body.kind);
      void reply.code(201);
      return { artefact };
    },
  );

  app.get(
    '/api/diagrams/:id/artefacts/:artefactId',
    { preHandler: guard('diagrams.read') },
    async (request) => {
      const { id, artefactId } = request.params as { id: string; artefactId: string };
      const { row, currentVersion } = await getArtefact(ctx, companyUser(request), id, artefactId);
      return { artefact: toArtefactDto(row, currentVersion) };
    },
  );

  // Without ?file= this is the whole draft as Markdown; with ?file=<index> it is one generated file.
  app.get(
    '/api/diagrams/:id/artefacts/:artefactId/download',
    { preHandler: guard('diagrams.read') },
    async (request, reply) => {
      const { id, artefactId } = request.params as { id: string; artefactId: string };
      const { file } = (request.query ?? {}) as { file?: string };
      const me = companyUser(request);
      const { row } = await getArtefact(ctx, me, id, artefactId);
      let name = `${slugify(row.title) || 'diagram'}-${row.kind}-v${row.diagram_version}.md`;
      let body = row.markdown;
      let mime = 'text/markdown; charset=utf-8';
      if (file !== undefined) {
        const index = Number(file);
        if (!Number.isInteger(index) || index < 0) throw badRequest('file must be a number');
        const f = artefactFile(row, index);
        name = f.name.replace(/[^A-Za-z0-9._-]/g, '_');
        body = f.body;
        mime = 'text/plain; charset=utf-8';
      }
      await audit(ctx.db, {
        companyId: me.companyId,
        user: me,
        action: 'artefact.download',
        targetType: 'diagram',
        targetId: id,
        details: { artefactId, kind: row.kind, file: file ?? null },
      });
      void reply
        .header('content-type', mime)
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('x-content-type-options', 'nosniff')
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'no-store');
      return body;
    },
  );

  app.delete(
    '/api/diagrams/:id/artefacts/:artefactId',
    { preHandler: guard('diagrams.write') },
    async (request) => {
      const { id, artefactId } = request.params as { id: string; artefactId: string };
      await deleteArtefact(ctx, companyUser(request), id, artefactId);
      return { ok: true };
    },
  );
}
