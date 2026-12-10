import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { IMPORT_FORMATS, isExportFormat } from '@bigpicture/exporters';
import { audit } from '../../lib/audit.js';
import { badRequest } from '../../lib/errors.js';
import { slugify } from '../../lib/ids.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { createDiagram } from '../diagrams/service.js';
import { exportDiagram, importDiagramText, proposeTransform, transformBody } from './service.js';

export const importBody = z.object({
  format: z.enum(IMPORT_FORMATS.map((f) => f.id) as [string, ...string[]]),
  content: z.string().min(1).max(2_000_000),
  title: z.string().min(1).max(300).optional(),
});

export function convertRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const limit = {
    config: {
      rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 20, timeWindow: '1 minute' },
    },
  };

  app.get(
    '/api/diagrams/:id/export',
    { preHandler: guard('diagrams.read'), ...limit },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { format } = (request.query ?? {}) as { format?: string };
      if (!format || !isExportFormat(format)) {
        throw badRequest('format must be one of: svg, pdf, mermaid, plantuml, drawio, markdown');
      }
      const file = await exportDiagram(ctx, companyUser(request), id, format);
      const name = `${slugify(file.title) || 'diagram'}.${file.extension}`;
      void reply
        .header('content-type', file.mime)
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('x-content-type-options', 'nosniff')
        // An exported SVG opened directly must never be able to run scripts.
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .header('cache-control', 'no-store');
      return typeof file.body === 'string' ? file.body : Buffer.from(file.body);
    },
  );

  app.post(
    '/api/diagrams/import',
    { preHandler: guard('diagrams.write'), ...limit },
    async (request, reply) => {
      const me = companyUser(request);
      const body = parse(importBody, request.body);
      const { diagram, warnings } = importDiagramText(
        body.format as 'mermaid' | 'plantuml' | 'drawio',
        body.content,
      );
      const title = (body.title ?? diagram.title).trim() || 'Imported diagram';
      const row = await createDiagram(ctx, me, {
        title,
        model: { ...diagram, title },
        versionKind: 'import',
        label: `Imported from ${body.format}`,
      });
      await audit(ctx.db, {
        companyId: me.companyId,
        user: me,
        action: 'diagram.import',
        targetType: 'diagram',
        targetId: row.id,
        details: { format: body.format, warnings: warnings.length },
      });
      void reply.code(201);
      return { id: row.id, title: row.title, warnings };
    },
  );

  app.post(
    '/api/diagrams/:id/transform',
    { preHandler: guard('diagrams.write'), ...limit },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = parse(transformBody, request.body);
      return { proposal: await proposeTransform(ctx, companyUser(request), id, body.target) };
    },
  );
}
