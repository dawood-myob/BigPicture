import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RateLimiter } from '../../lib/ratelimit.js';
import { companyUser, guard, parse } from '../../lib/http.js';
import { createShare, listShares, openShare, revokeShare, shareKey } from './service.js';

export const createShareBody = z.object({
  access: z.enum(['public', 'password']),
  password: z.string().max(200).optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
const openBody = z.object({ password: z.string().max(200).optional() }).default({});

export function shareRoutes(app: FastifyInstance): void {
  const { ctx } = app;
  const perIp = new RateLimiter(60, 60_000, Date.now, 'Too many requests; try again in a minute');
  const perLink = new RateLimiter(
    10,
    15 * 60_000,
    Date.now,
    'Too many password attempts for this link; try again later',
  );

  // Managing links is an administrator task: it decides what leaves the company.
  app.get('/api/diagrams/:id/shares', { preHandler: guard('settings.manage') }, async (request) => {
    const { id } = request.params as { id: string };
    return { shares: await listShares(ctx, companyUser(request), id) };
  });

  app.post(
    '/api/diagrams/:id/shares',
    { preHandler: guard('settings.manage') },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const share = await createShare(
        ctx,
        companyUser(request),
        id,
        parse(createShareBody, request.body),
      );
      void reply.code(201);
      return { share };
    },
  );

  app.delete(
    '/api/diagrams/:id/shares/:shareId',
    { preHandler: guard('settings.manage') },
    async (request) => {
      const { id, shareId } = request.params as { id: string; shareId: string };
      await revokeShare(ctx, companyUser(request), id, shareId);
      return { ok: true };
    },
  );

  // Public: no sign-in. A link is a bearer secret, so every answer for a bad link is the same 404.
  app.post('/api/share/:token/open', async (request, reply) => {
    perIp.consume(`ip:${request.ip}`);
    const { token } = request.params as { token: string };
    const { password } = parse(openBody, request.body);
    if (password) perLink.consume(shareKey(token));
    const opened = await openShare(ctx, token, password);
    void reply.header('cache-control', 'no-store').header('x-robots-tag', 'noindex, nofollow');
    return { access: opened.access, diagram: opened.diagram };
  });
}
