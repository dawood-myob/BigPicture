import type { FastifyInstance } from 'fastify';
import { companyUser, guard } from '../../lib/http.js';
import { loadKnowledgeGraph } from './graph.js';

export function knowledgeRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const limit = {
    config: {
      rateLimit: { max: ctx.config.NODE_ENV === 'test' ? 1000 : 30, timeWindow: '1 minute' },
    },
  };

  app.get(
    '/api/knowledge/graph',
    { preHandler: guard('diagrams.read'), ...limit },
    async (request) => ({ graph: await loadKnowledgeGraph(ctx, companyUser(request)) }),
  );
}
