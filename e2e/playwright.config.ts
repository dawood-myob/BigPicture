import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Starts its own copy of the app (embedded database, local file storage, inline job queue) and a
// fake AI server, so it needs no Docker. Run `pnpm build` first.
//   E2E_BROWSER_CHANNEL=msedge pnpm e2e     (use an installed browser instead of downloading one)
const APP_PORT = Number(process.env.E2E_APP_PORT ?? 3300);
const LLM_PORT = Number(process.env.E2E_LLM_PORT ?? 4011);
const dataDir = mkdtempSync(join(tmpdir(), 'bigpicture-e2e-'));
const channel = process.env.E2E_BROWSER_CHANNEL || undefined;
const use = { baseURL: `http://127.0.0.1:${APP_PORT}`, trace: 'retain-on-failure' as const };
const adminState = fileURLToPath(new URL('./.auth/acme-admin.json', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  outputDir: './test-results',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use,
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/, use: { ...devices['Desktop Chrome'], channel } },
    {
      name: 'desktop',
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], channel, storageState: adminState },
    },
    {
      name: 'phone',
      dependencies: ['setup'],
      use: { ...devices['Pixel 7'], channel, storageState: adminState },
    },
  ],
  webServer: [
    {
      command: 'node e2e/fake-llm.mjs',
      cwd: '..',
      url: `http://127.0.0.1:${LLM_PORT}/v1/models`,
      env: { FAKE_LLM_PORT: String(LLM_PORT) },
      reuseExistingServer: false,
    },
    {
      command: 'node apps/api/dist/main.js',
      cwd: '..',
      url: `http://127.0.0.1:${APP_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        API_HOST: '127.0.0.1',
        API_PORT: String(APP_PORT),
        DATA_DIR: dataDir,
        WEB_DIST: 'apps/web/dist',
        SEED_DEMO: 'true',
        ADMIN_PASSWORD: 'E2e-Platform-Pass-1',
        BP_SECRET_KEY: 'e2e-secret-key-that-is-long-enough-123456',
        AI_ALLOW_PRIVATE_ENDPOINTS: 'true',
        LOG_LEVEL: 'warn',
      },
    },
  ],
});
