import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Property tests run hundreds of cases: about a second alone, several when every file runs at once.
  test: { include: ['test/**/*.test.ts'], environment: 'node', testTimeout: 30_000 },
});
