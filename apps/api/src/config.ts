import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.string().default('info'),
  API_HOST: z.string().default('0.0.0.0'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  PUBLIC_URL: z.string().url().optional(),
  ALLOWED_ORIGINS: z.string().optional(),
  DATABASE_URL: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).optional(),
  DATA_DIR: z.string().default('./data'),
  WEB_DIST: z.string().optional(),

  ADMIN_USERNAME: z.string().min(3).default('admin'),
  ADMIN_PASSWORD: z.string().min(10).optional(),
  COOKIE_SECURE: bool,
  TRUST_PROXY: bool,
  SEED_DEMO: bool,
  BP_SECRET_KEY: z.string().min(32).optional(),

  S3_ENDPOINT: z.string().min(1).optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('bigpicture'),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),

  MAX_UPLOAD_MB: z.coerce.number().positive().max(100).default(10),
  AI_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(30),
  AI_ALLOW_PRIVATE_ENDPOINTS: bool,
  API_TOKEN_MAX_PER_COMPANY: z.coerce.number().int().positive().default(50),
  // Who may put /embed/<link> in an iframe: "*" or a comma-separated list of origins.
  EMBED_ALLOWED_ORIGINS: z
    .string()
    .default('*')
    .refine(
      (v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .every((s) => s === '*' || /^https?:\/\/[^\s;,'"]+$/.test(s)),
      'must be "*" or comma-separated http(s) origins',
    ),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  const config = result.data;
  if (config.NODE_ENV === 'production') {
    const missing = [
      !config.DATABASE_URL && 'DATABASE_URL',
      !config.ADMIN_PASSWORD && 'ADMIN_PASSWORD',
      !config.BP_SECRET_KEY && 'BP_SECRET_KEY',
    ].filter(Boolean);
    if (missing.length) {
      throw new Error(
        `Invalid environment configuration: ${missing.join(', ')} required in production`,
      );
    }
  }
  return config;
}

/** Test helper: a complete config with safe defaults. */
export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({ NODE_ENV: 'test', ADMIN_PASSWORD: 'Platform-Secret-123', ...overrides });
}
