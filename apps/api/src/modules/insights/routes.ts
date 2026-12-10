import type { FastifyInstance } from 'fastify';
import { slugify } from '../../lib/ids.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  chat,
  chatBody,
  chatHistory,
  clearChat,
  deleteDoc,
  generateDocs,
  getDoc,
  listDocs,
  toDocDto,
} from './service.js';

export function insightRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const limit = {
    config: {
      rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 20, timeWindow: '1 minute' },
    },
  };

  app.get('/api/diagrams/:id/docs', { preHandler: guard('diagrams.read') }, async (request) => {
    const { id } = request.params as { id: string };
    return listDocs(ctx, companyUser(request), id);
  });

  app.post(
    '/api/diagrams/:id/docs',
    { preHandler: guard('diagrams.write'), ...limit },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const doc = await generateDocs(ctx, companyUser(request), id);
      void reply.code(201);
      return { doc };
    },
  );

  app.get(
    '/api/diagrams/:id/docs/:docId',
    { preHandler: guard('diagrams.read') },
    async (request) => {
      const { id, docId } = request.params as { id: string; docId: string };
      const { row, currentVersion } = await getDoc(ctx, companyUser(request), id, docId);
      return { doc: toDocDto(row, currentVersion) };
    },
  );

  app.get(
    '/api/diagrams/:id/docs/:docId/download',
    { preHandler: guard('diagrams.read') },
    async (request, reply) => {
      const { id, docId } = request.params as { id: string; docId: string };
      const { row } = await getDoc(ctx, companyUser(request), id, docId);
      const name = `${slugify(row.title) || 'diagram'}-v${row.diagram_version}.md`;
      void reply
        .header('content-type', 'text/markdown; charset=utf-8')
        .header('content-disposition', `attachment; filename="${name}"`)
        .header('x-content-type-options', 'nosniff');
      return row.markdown;
    },
  );

  app.delete(
    '/api/diagrams/:id/docs/:docId',
    { preHandler: guard('diagrams.write') },
    async (request) => {
      const { id, docId } = request.params as { id: string; docId: string };
      await deleteDoc(ctx, companyUser(request), id, docId);
      return { ok: true };
    },
  );

  app.get('/api/diagrams/:id/chat', { preHandler: guard('diagrams.read') }, async (request) => {
    const { id } = request.params as { id: string };
    return chatHistory(ctx, companyUser(request), id);
  });

  app.post(
    '/api/diagrams/:id/chat',
    { preHandler: guard('diagrams.read'), ...limit },
    async (request) => {
      const { id } = request.params as { id: string };
      const body = parse(chatBody, request.body);
      return chat(ctx, companyUser(request), id, body);
    },
  );

  app.delete('/api/diagrams/:id/chat', { preHandler: guard('diagrams.read') }, async (request) => {
    const { id } = request.params as { id: string };
    await clearChat(ctx, companyUser(request), id);
    return { ok: true };
  });
}
