import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { resolve } from 'node:path';
import { ZodError } from 'zod';
import { authRoutes } from './auth/routes.js';
import { loadSession } from './auth/service.js';
import type { AppContext } from './context.js';
import { HttpError } from './lib/errors.js';
import { CSRF_HEADER, CSRF_VALUE, SESSION_COOKIE } from './lib/http.js';
import { aiRoutes } from './modules/ai/routes.js';
import { convertRoutes } from './modules/convert/routes.js';
import { deriveRoutes } from './modules/derive/routes.js';
import { diagramRoutes } from './modules/diagrams/routes.js';
import { insightRoutes } from './modules/insights/routes.js';
import { integrationRoutes } from './modules/integrations/routes.js';
import { knowledgeRoutes } from './modules/knowledge/routes.js';
import { LiveHub } from './modules/live/hub.js';
import { openApiRoutes, trackRoutes } from './modules/openapi/spec.js';
import { organiseRoutes } from './modules/repository/organise.js';
import { reviewRoutes } from './modules/repository/review.js';
import { versionRoutes } from './modules/repository/versions.js';
import { shareRoutes } from './modules/share/routes.js';
import { sketchRoutes } from './modules/sketches/routes.js';
import { startSketchWorker } from './modules/sketches/service.js';
import { tokenRoutes } from './modules/tokens/routes.js';
import { authenticateToken } from './modules/tokens/service.js';
import { userRoutes } from './modules/users/routes.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger:
      config.NODE_ENV === 'test'
        ? false
        : { level: config.LOG_LEVEL, redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 5 * 1024 * 1024,
  });
  app.decorate('ctx', ctx);
  app.decorateRequest('auth', null);
  app.decorateRequest('sessionToken', null);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        frameAncestors: ["'none'"],
      },
    },
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  // Identify the caller and enforce the CSRF header on cookie-authenticated writes.
  app.addHook('onRequest', async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      request.sessionToken = token;
      request.auth = await loadSession(ctx, token);
    }
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!request.auth && bearer && request.url.startsWith('/api/')) {
      request.auth = await authenticateToken(ctx, bearer);
    }
    // Every state-changing request needs the custom header (including login); API tokens are exempt.
    if (
      !SAFE_METHODS.has(request.method) &&
      request.url.startsWith('/api/') &&
      request.auth?.via !== 'token'
    ) {
      if (request.headers[CSRF_HEADER] !== CSRF_VALUE) {
        throw new HttpError(403, 'csrf', 'Missing CSRF header');
      }
    }
  });

  // Embedded viewer pages may be framed by the configured origins; everything else may not be framed.
  const embedOrigins = config.EMBED_ALLOWED_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.url.startsWith('/embed/')) {
      const csp = String(reply.getHeader('content-security-policy') ?? '');
      reply.header(
        'content-security-policy',
        csp.replace(
          /frame-ancestors [^;]*/,
          `frame-ancestors ${embedOrigins.join(' ') || "'none'"}`,
        ),
      );
      reply.removeHeader('x-frame-options');
    }
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof HttpError) {
      return reply
        .code(error.status)
        .send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error instanceof ZodError) {
      return reply
        .code(400)
        .send({ error: { code: 'bad_request', message: 'Invalid input', details: error.issues } });
    }
    const err = error as { statusCode?: number; code?: string; message: string };
    if (err.statusCode && err.statusCode < 500) {
      return reply
        .code(err.statusCode)
        .send({ error: { code: err.code ?? 'error', message: err.message } });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal', message: 'Internal server error' } });
  });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Not found' } });
    }
    if (config.WEB_DIST && request.method === 'GET') return reply.sendFile('index.html');
    return reply.code(404).send('Not found');
  });

  if (config.WEB_DIST) {
    await app.register(fastifyStatic, { root: resolve(config.WEB_DIST), wildcard: false });
  }

  const routes = trackRoutes(app);
  app.decorate('routeInfo', routes);
  app.get('/api/health', () => ({ status: 'ok' }));
  authRoutes(app);
  userRoutes(app);
  diagramRoutes(app);
  organiseRoutes(app);
  versionRoutes(app);
  reviewRoutes(app);
  aiRoutes(app);
  insightRoutes(app);
  convertRoutes(app);
  deriveRoutes(app);
  knowledgeRoutes(app);
  sketchRoutes(app);
  tokenRoutes(app);
  shareRoutes(app);
  integrationRoutes(app);
  openApiRoutes(app, routes);

  await startSketchWorker(ctx);
  const live = new LiveHub(ctx);
  live.attach(app.server);
  ctx.live = live;
  // Finish running jobs and store live edits before the caller closes the database.
  app.addHook('onClose', async () => {
    await live.close();
    await ctx.queue.close();
    await ctx.store.close();
  });

  return app;
}
