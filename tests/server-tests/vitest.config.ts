import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Load @botream/shared from TypeScript source, like the server's dev mode.
const conditions = ['@botream/source', 'module', 'node', 'development|production'];

/** Absolute, forward-slash path of the code under test (it lives outside this package). */
const SOURCE = fileURLToPath(new URL('../../server/src', import.meta.url)).replaceAll('\\', '/');

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    environment: 'node',
    globalSetup: './setup/global-setup.ts',
    // All files share one test database.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      allowExternal: true,
      include: [`${SOURCE}/**/*.ts`],
      exclude: ['**/generated/**', '**/prisma/**', `${SOURCE}/index.ts`],
      reporter: ['text-summary', 'text', 'html'],
      reportsDirectory: './coverage',
    },
  },
});
