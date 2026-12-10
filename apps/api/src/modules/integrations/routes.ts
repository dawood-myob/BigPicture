import type { FastifyInstance } from 'fastify';
import { companyUser, guard, parse } from '../../lib/http.js';
import {
  createIntegration,
  createIntegrationBody,
  deleteIntegration,
  listDeliveries,
  listIntegrations,
  listKinds,
  testIntegration,
  updateIntegration,
  updateIntegrationBody,
} from './service.js';
import { EVENTS } from './types.js';

export function integrationRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const admin = { preHandler: guard('settings.manage') };

  app.get('/api/integrations', admin, async (request) => ({
    kinds: listKinds(),
    events: EVENTS,
    integrations: await listIntegrations(ctx, companyUser(request)),
  }));

  app.post('/api/integrations', admin, async (request, reply) => {
    const created = await createIntegration(
      ctx,
      companyUser(request),
      parse(createIntegrationBody, request.body),
    );
    void reply.code(201).header('cache-control', 'no-store');
    return created;
  });

  app.patch('/api/integrations/:id', admin, async (request, reply) => {
    const { id } = request.params as { id: string };
    const updated = await updateIntegration(
      ctx,
      companyUser(request),
      id,
      parse(updateIntegrationBody, request.body),
    );
    void reply.header('cache-control', 'no-store');
    return updated;
  });

  app.delete('/api/integrations/:id', admin, async (request) => {
    const { id } = request.params as { id: string };
    await deleteIntegration(ctx, companyUser(request), id);
    return { ok: true };
  });

  app.post('/api/integrations/:id/test', admin, async (request) => {
    const { id } = request.params as { id: string };
    return { result: await testIntegration(ctx, companyUser(request), id) };
  });

  app.get('/api/integrations/:id/deliveries', admin, async (request) => {
    const { id } = request.params as { id: string };
    return { deliveries: await listDeliveries(ctx, companyUser(request), id) };
  });
}
