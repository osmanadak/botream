import { defineConfig } from 'vitest/config';

// Load @task1/shared from TypeScript source, like the server's dev mode.
const conditions = ['@task1/source', 'module', 'node', 'development|production'];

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
  },
});
