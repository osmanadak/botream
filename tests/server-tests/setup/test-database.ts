import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';

export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../server');

const TEST_DATABASE_NAME = 'Task1_Test';

/**
 * Derives the test database URL from server/.env by swapping the database name.
 * Throws rather than ever returning a URL that points at a non-test database.
 */
export function getTestDatabaseUrl(): string {
  const parsed = loadDotenv({ path: path.join(SERVER_DIR, '.env'), processEnv: {} }).parsed ?? {};
  const baseUrl = process.env.TEST_DATABASE_URL ?? parsed.DATABASE_URL;
  if (!baseUrl) throw new Error('DATABASE_URL is not configured in server/.env');

  const testUrl = process.env.TEST_DATABASE_URL ?? baseUrl.replace(/database=[^;]+/i, `database=${TEST_DATABASE_NAME}`);
  if (!new RegExp(`database=${TEST_DATABASE_NAME};`, 'i').test(`${testUrl};`)) {
    throw new Error(`Refusing to run tests: database must be ${TEST_DATABASE_NAME}`);
  }
  return testUrl;
}
