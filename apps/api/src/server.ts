import Fastify, { type FastifyInstance } from 'fastify';
import type { AppConfig } from './config.js';

export function buildServer(config: Pick<AppConfig, 'NODE_ENV'>): FastifyInstance {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info' },
  });

  app.get('/health', () => ({ status: 'ok' }));

  return app;
}
