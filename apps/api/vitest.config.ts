import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Each test file boots its own in-process Postgres (PGlite), which is slow when files run in parallel.
    hookTimeout: 90_000,
    testTimeout: 30_000,
  },
});
