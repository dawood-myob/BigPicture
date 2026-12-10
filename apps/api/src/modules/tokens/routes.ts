import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { companyUser, guard, parse } from '../../lib/http.js';
import { TOKEN_SCOPES, createToken, listTokens, revokeToken } from './service.js';

export const createTokenBody = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.enum(TOKEN_SCOPES)).min(1).max(TOKEN_SCOPES.length),
  expiresInDays: z.number().int().min(1).max(365).default(90),
});

// No permission is named, so API tokens can never manage tokens: only a signed-in session can.
export function tokenRoutes(app: FastifyInstance): void {
  const { ctx } = app;

  app.get('/api/tokens', { preHandler: guard() }, async (request) => {
    return { tokens: await listTokens(ctx, companyUser(request)), scopes: TOKEN_SCOPES };
  });

  app.post('/api/tokens', { preHandler: guard() }, async (request, reply) => {
    const me = companyUser(request);
    const created = await createToken(ctx, me, parse(createTokenBody, request.body));
    void reply.code(201).header('cache-control', 'no-store');
    // The secret is shown once; only its hash is stored.
    return { token: created };
  });

  app.delete('/api/tokens/:id', { preHandler: guard() }, async (request) => {
    const { id } = request.params as { id: string };
    await revokeToken(ctx, companyUser(request), id);
    return { ok: true };
  });

  // Lets an integration check that its token works and see what it may do.
  app.get('/api/token-info', { preHandler: guard('diagrams.read') }, (request) => {
    const me = companyUser(request);
    return {
      user: me.displayName,
      company: me.companyName,
      via: me.via,
      scopes: me.scopes ?? [],
    };
  });
}
