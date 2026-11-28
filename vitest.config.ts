import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname),
      'server-only': path.resolve(import.meta.dirname, 'tests/fixtures/server-only.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Tests never call a real model or database.
    env: { LLM_API_KEY: '', OPENROUTER_API_KEY: '', LLM_BASE_URL: '', DATABASE_URL: '' },
    testTimeout: 30_000,
  },
});
