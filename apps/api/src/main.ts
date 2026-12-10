import { buildApp } from './app.js';
import { createContext } from './bootstrap.js';
import { loadConfig } from './config.js';
import { seedDemo } from './seed.js';

const config = loadConfig();
const ctx = await createContext(config);
if (config.SEED_DEMO && config.NODE_ENV !== 'production') await seedDemo(ctx);
const app = await buildApp(ctx);

const shutdown = async () => {
  await app.close();
  await ctx.db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

try {
  await app.listen({ host: config.API_HOST, port: config.API_PORT });
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
