/**
 * Starts the API server for the browser tests, on the Task1_Test database (never the
 * development one) and with its own schedule queue. Run from the server directory so the
 * remaining settings (secrets) come from server/.env.
 */
import { getTestDatabaseUrl } from '../../tests/server-tests/setup/test-database.js';

const apiPort = process.env.E2E_API_PORT ?? '3200';
const webPort = process.env.E2E_WEB_PORT ?? '5175';

Object.assign(process.env, {
  DATABASE_URL: getTestDatabaseUrl(),
  PORT: apiPort,
  CORS_ORIGIN: `http://localhost:${webPort}`,
  QUEUE_PREFIX: 'task1e2e',
  LOG_LEVEL: 'warn',
  NODE_ENV: 'development',
});

await import('../../server/src/index.js');
