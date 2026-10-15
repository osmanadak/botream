import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { needsSetup, serverConfigPath, withServerConfig } from './config/server-config.js';
import { resolveWebRoot } from './plugins/web-app.js';
import { createPrismaClient } from './prisma/client.js';
import { applyMigrations } from './setup/migrator.js';
import { buildSetupApp } from './setup/setup-app.js';

let current: FastifyInstance | null = null;

async function listen(app: FastifyInstance, host: string, port: number): Promise<void> {
  current = app;
  try {
    await app.listen({ host, port });
  } catch (error) {
    app.log.fatal(error, 'Failed to start server');
    process.exit(1);
  }
}

/** Brings the database up to date before serving (a new version may bring migrations). */
async function migrate(databaseUrl: string): Promise<Awaited<ReturnType<typeof applyMigrations>>> {
  const prisma = createPrismaClient(databaseUrl);
  try {
    return await applyMigrations(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

/** Whether the database has any user (after bringing it up to date, so a new database works too). */
async function hasUsers(databaseUrl: string): Promise<boolean> {
  await migrate(databaseUrl);
  const prisma = createPrismaClient(databaseUrl);
  try {
    return (await prisma.user.count()) > 0;
  } finally {
    await prisma.$disconnect();
  }
}

async function startServer(): Promise<void> {
  const env = loadEnv(withServerConfig());
  // Migrations first: building the app already reads the database (agents marked offline,
  // the trial start), which fails on a new, empty database.
  const { applied, modified } = await migrate(env.DATABASE_URL);
  const app = await buildApp(env);
  if (applied.length > 0) app.log.info({ migrations: applied }, 'Database updated');
  if (modified.length > 0) app.log.warn({ migrations: modified }, 'Migrations changed after they were applied');
  await listen(app, env.HOST, env.PORT);
}

/**
 * Starts the server, or the setup wizard when it is not configured yet (first run after
 * installation). Setup saves the config, closes itself and the normal server takes over the
 * same port without a restart.
 */
async function main(): Promise<void> {
  const env = withServerConfig();
  // Configured, and the database has users: the normal server. A configured server whose
  // database has no users yet (e.g. the installer pointed an existing configuration at a new
  // database) shows setup, which then only asks for the first administrator.
  if (!needsSetup(env) && (await hasUsers(env.DATABASE_URL!))) return startServer();

  const host = env.HOST ?? '0.0.0.0';
  const port = Number(env.PORT ?? 3000);
  const setup = await buildSetupApp({
    configPath: serverConfigPath(),
    webRoot: resolveWebRoot(env.WEB_ROOT),
    logLevel: env.LOG_LEVEL ?? 'info',
    onComplete: () =>
      void setup
        .close()
        .then(startServer)
        .catch((error: unknown) => {
          setup.log.fatal(error, 'The server could not start after setup');
          process.exit(1);
        }),
  });
  setup.log.warn(`Botream is not set up yet: open http://localhost:${port} in a browser on this server`);
  await listen(setup, host, port);
}

const shutdown = async (signal: string): Promise<void> => {
  current?.log.info({ signal }, 'Shutting down server');
  await current?.close(); // also disconnects Prisma (onClose hook)
  process.exit(0);
};
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
// Windows has no SIGTERM for a child process: the service host (Task1.ServerHost) asks for a
// clean stop by closing our standard input.
if (process.env.TASK1_STDIN_SHUTDOWN === '1') {
  process.stdin.resume();
  process.stdin.once('end', () => void shutdown('service stop'));
}

void main();
