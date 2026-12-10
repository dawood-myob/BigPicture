import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PROVIDER_IDS } from '@bigpicture/llm';
import { notFound } from '../../lib/errors.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { RateLimiter } from '../../lib/ratelimit.js';
import {
  aiStatus,
  deleteProvider,
  listProviderModels,
  listProviders,
  saveProvider,
  setDefaultProvider,
  testProvider,
  usageSummary,
} from './service.js';

const providerParam = z.object({ provider: z.enum(PROVIDER_IDS) });
const text = (max: number) => z.string().max(max).optional();
const settingsBody = z.object({
  apiKey: text(500),
  model: text(200),
  endpoint: text(500),
  deployment: text(200),
  apiVersion: text(50),
});
const usageQuery = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

export function aiRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  // Looking up models costs no tokens, but it still calls another server, so keep it modest.
  const modelLookups = new RateLimiter(
    20,
    60_000,
    Date.now,
    'Too many model lookups; try again in a minute',
  );

  // Any signed-in user can see whether AI features are available.
  app.get('/api/ai/status', { preHandler: guard('diagrams.read') }, async (request) =>
    aiStatus(ctx, companyUser(request).companyId),
  );

  app.get('/api/ai/providers', { preHandler: guard('settings.manage') }, async (request) => ({
    providers: await listProviders(ctx, companyUser(request).companyId),
  }));

  app.put(
    '/api/ai/providers/:provider',
    { preHandler: guard('settings.manage') },
    async (request) => {
      const me = companyUser(request);
      const { provider } = parse(providerParam, request.params);
      await saveProvider(ctx, me, provider, parse(settingsBody, request.body));
      return { providers: await listProviders(ctx, me.companyId) };
    },
  );

  app.delete(
    '/api/ai/providers/:provider',
    { preHandler: guard('settings.manage') },
    async (request) => {
      const me = companyUser(request);
      const { provider } = parse(providerParam, request.params);
      if (!(await deleteProvider(ctx, me, provider))) throw notFound('AI provider');
      return { providers: await listProviders(ctx, me.companyId) };
    },
  );

  app.post(
    '/api/ai/providers/:provider/test',
    { preHandler: guard('settings.manage') },
    async (request) => {
      const me = companyUser(request);
      const { provider } = parse(providerParam, request.params);
      return testProvider(ctx, me, provider, parse(settingsBody, request.body ?? {}));
    },
  );

  app.post(
    '/api/ai/providers/:provider/models',
    { preHandler: guard('settings.manage') },
    async (request) => {
      const me = companyUser(request);
      const { provider } = parse(providerParam, request.params);
      modelLookups.consume(me.companyId);
      return listProviderModels(
        ctx,
        me.companyId,
        provider,
        parse(settingsBody, request.body ?? {}),
      );
    },
  );

  app.put('/api/ai/default', { preHandler: guard('settings.manage') }, async (request) => {
    const me = companyUser(request);
    const { provider } = parse(providerParam, request.body);
    if (!(await setDefaultProvider(ctx, me, provider))) throw notFound('AI provider');
    return { providers: await listProviders(ctx, me.companyId) };
  });

  app.get('/api/ai/usage', { preHandler: guard('settings.manage') }, async (request) => {
    const { days } = parse(usageQuery, request.query);
    return usageSummary(ctx, companyUser(request).companyId, days);
  });
}
