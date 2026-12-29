import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Test @botream/shared from TypeScript source.
const conditions = ['@botream/source', 'module', 'node', 'development|production'];

/** Absolute, forward-slash path of the code under test (it lives outside this package). */
const SOURCE = fileURLToPath(new URL('../../packages/shared/src', import.meta.url)).replaceAll('\\', '/');

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    environment: 'node',
    coverage: {
      provider: 'v8',
      allowExternal: true,
      include: [`${SOURCE}/**/*.ts`],
      exclude: ['**/types/**', '**/index.ts'],
      reporter: ['text-summary', 'text', 'html'],
      reportsDirectory: './coverage',
    },
  },
});
