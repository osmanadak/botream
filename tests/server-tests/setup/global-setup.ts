import { execSync } from 'node:child_process';
import { getTestDatabaseUrl, SERVER_DIR } from './test-database.js';

/**
 * Brings the test database schema up to date (non-destructive: applies pending migrations only).
 * Each test file cleans the data it needs in beforeEach.
 */
export default function globalSetup(): void {
  execSync('npx prisma migrate deploy', {
    cwd: SERVER_DIR,
    env: { ...process.env, DATABASE_URL: getTestDatabaseUrl() },
    stdio: 'pipe',
  });
}
