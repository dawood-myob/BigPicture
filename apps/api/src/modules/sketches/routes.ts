import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  IMAGE_TYPES,
  confirmSketch,
  createSketch,
  deleteSketch,
  listSketches,
  loadSketch,
  retrySketch,
  toSketchDto,
} from './service.js';
import { toDiagramDto } from '../diagrams/service.js';

const uploadQuery = z.object({ title: z.string().trim().min(1).max(300).optional() });
export const confirmBody = z.object({ model: z.unknown() });

export function sketchRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const maxBytes = Math.floor(ctx.config.MAX_UPLOAD_MB * 1024 * 1024);

  // Images are posted as the raw request body (no multipart), so the declared type and size are
  // enforced by the framework before the handler runs. The handler then checks the real content.
  app.addContentTypeParser(
    [...IMAGE_TYPES],
    { parseAs: 'buffer', bodyLimit: maxBytes },
    (_req, body, done) => {
      done(null, body);
    },
  );

  app.post(
    '/api/sketches',
    {
      preHandler: guard('diagrams.write'),
      bodyLimit: maxBytes,
      config: {
        rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 30, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const me = companyUser(request);
      const query = parse(uploadQuery, request.query);
      const contentType = (request.headers['content-type'] ?? '').split(';')[0]?.trim() ?? '';
      if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
        throw new HttpError(
          415,
          'unsupported_media',
          'Send the image as the request body (PNG, JPEG or WebP)',
        );
      }
      const row = await createSketch(ctx, me, {
        title: query.title ?? 'Untitled sketch',
        data: request.body,
        contentType,
      });
      void reply.code(202);
      return { sketch: toSketchDto(row) };
    },
  );

  app.get('/api/sketches', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    return { sketches: (await listSketches(ctx, me.companyId)).map((r) => toSketchDto(r)) };
  });

  app.get('/api/sketches/:id', { preHandler: guard('diagrams.read') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    return { sketch: toSketchDto(await loadSketch(ctx, me.companyId, id), true) };
  });

  app.get(
    '/api/sketches/:id/image',
    { preHandler: guard('diagrams.read') },
    async (request, reply) => {
      const me = companyUser(request);
      const { id } = request.params as { id: string };
      const row = await loadSketch(ctx, me.companyId, id);
      const stored = await ctx.store.get(row.storage_key);
      if (!stored) throw new HttpError(404, 'not_found', 'The image is no longer available');
      return reply
        .header('content-type', row.content_type)
        .header('cache-control', 'private, max-age=300')
        .header('x-content-type-options', 'nosniff')
        .send(stored.data);
    },
  );

  app.post('/api/sketches/:id/retry', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    return { sketch: toSketchDto(await retrySketch(ctx, me, id)) };
  });

  app.post(
    '/api/sketches/:id/confirm',
    { preHandler: guard('diagrams.write') },
    async (request, reply) => {
      const me = companyUser(request);
      const { id } = request.params as { id: string };
      const body = parse(confirmBody, request.body);
      const diagram = await confirmSketch(ctx, me, id, body.model);
      void reply.code(201);
      return { diagram: toDiagramDto(diagram) };
    },
  );

  app.delete('/api/sketches/:id', { preHandler: guard('diagrams.write') }, async (request) => {
    const me = companyUser(request);
    const { id } = request.params as { id: string };
    await deleteSketch(ctx, me, id);
    return { ok: true };
  });
}
