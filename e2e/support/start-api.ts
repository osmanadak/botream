/**
 * Starts the API server for the browser tests, on the Task1_E2E database (never the
 * development one). Run from the server directory so the remaining settings (secrets) come
 * from server/.env.
 *
 * Licensing: the server trusts a throwaway public key made here (not the product key); its
 * private key is written to a temporary file so the tests can sign their own license files, for a
 * fixed server key (E2E_SERVER_KEY).
 */
import { generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { getTestDatabaseUrl } from '../../tests/server-tests/setup/test-database.js';
import { E2E_SERVER_KEY, LICENSE_TEST_KEY_FILE } from './license-key.js';

const apiPort = process.env.E2E_API_PORT ?? '3200';
const webPort = process.env.E2E_WEB_PORT ?? '5175';

Object.assign(process.env, {
  DATABASE_URL: getTestDatabaseUrl(),
  PORT: apiPort,
  CORS_ORIGIN: `http://localhost:${webPort}`,
  LOG_LEVEL: 'warn',
  NODE_ENV: 'development',
  // The browser tests sign in far more often than people do.
  LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
});

const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });

const { buildApp } = await import('../../server/src/app.js');
const { loadEnv } = await import('../../server/src/config/env.js');
const { withServerConfig } = await import('../../server/src/config/server-config.js');
const { createPrismaClient } = await import('../../server/src/prisma/client.js');
const { applyMigrations } = await import('../../server/src/setup/migrator.js');

const env = loadEnv(withServerConfig());
// The first run creates the test database (its name comes from getTestDatabaseUrl, a test name only).
const database = /database=([^;]+)/i.exec(env.DATABASE_URL)![1]!;
const master = createPrismaClient(env.DATABASE_URL.replace(/database=[^;]+/i, 'database=master'));
try {
  await master.$executeRawUnsafe(`IF DB_ID(N'${database}') IS NULL CREATE DATABASE [${database}]`);
} finally {
  await master.$disconnect();
}
const prisma = createPrismaClient(env.DATABASE_URL);
try {
  await applyMigrations(prisma);
} finally {
  await prisma.$disconnect();
}
const app = await buildApp(env, { licensePublicKey: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), serverKey: E2E_SERVER_KEY });
await app.listen({ host: env.HOST, port: env.PORT });
// Only once listening: a second start that cannot get the port must not replace the key.
writeFileSync(LICENSE_TEST_KEY_FILE, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 'utf8');

const shutdown = async (): Promise<void> => {
  await app.close();
  process.exit(0);
};
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
