import { defineConfig } from 'vitest/config';

// Test @task1/shared from TypeScript source.
const conditions = ['@task1/source', 'module', 'node', 'development|production'];

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { environment: 'node' },
});
