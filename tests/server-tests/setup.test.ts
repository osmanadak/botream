import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { databaseConnectionSchema, type CompleteSetupResponse, type DatabaseCheck, type DatabaseConnectionInput } from '@botream/shared';
import { buildApp } from '../../server/src/app.js';
import { loadEnv } from '../../server/src/config/env.js';
import { readServerConfig, writeServerConfig } from '../../server/src/config/server-config.js';
import { createPrismaClient } from '../../server/src/prisma/client.js';
import { buildDatabaseUrl, parseDatabaseUrl } from '../../server/src/setup/database-url.js';
import { applyMigrations } from '../../server/src/setup/migrator.js';
import { buildSetupApp } from '../../server/src/setup/setup-app.js';
import { getTestDatabaseUrl } from './setup/test-database.js';

/** A database of its own, created by setup and dropped afterwards. */
const DATABASE = 'Botream_SetupTest';

/** Host, port, login and password of the test SQL Server, from the test database URL. */
function testServer(): DatabaseConnectionInput {
  const url = getTestDatabaseUrl();
  const [hostPart, ...parts] = url.replace(/^sqlserver:\/\//, '').split(';');
  const params = Object.fromEntries(parts.map((part) => part.split('=')).map(([key, ...value]) => [key!.toLowerCase(), value.join('=').replace(/^\{|\}$/g, '')]));
  const [host, port] = hostPart!.split(':');
  return { host: host!, port: Number(port ?? 1433), database: DATABASE, username: params.user ?? params.username!, password: params.password!, trustServerCertificate: true };
}

async function dropDatabase(): Promise<void> {
  const master = createPrismaClient(buildDatabaseUrl(databaseConnectionSchema.parse(testServer()), 'master'));
  await master.$executeRawUnsafe(`IF DB_ID(N'${DATABASE}') IS NOT NULL BEGIN ALTER DATABASE [${DATABASE}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${DATABASE}]; END`);
  await master.$disconnect();
}

let app: FastifyInstance;
let configDir: string;
const onComplete = vi.fn();

beforeAll(async () => {
  await dropDatabase();
  configDir = mkdtempSync(join(tmpdir(), 'botream-setup-'));
  // What the installer writes before setup; setup must keep it.
  writeServerConfig(join(configDir, 'server.json'), { PORT: '3456' });
  app = await buildSetupApp({ configPath: join(configDir, 'server.json'), webRoot: null, logLevel: 'silent', onComplete });
}, 60_000);

afterAll(async () => {
  await app.close();
  rmSync(configDir, { recursive: true, force: true });
  await dropDatabase();
}, 60_000);

const post = (url: string, payload: object, remoteAddress = '127.0.0.1') => app.inject({ method: 'POST', url, payload, remoteAddress });

describe('first-run setup', () => {
  it('only answers on the server itself and refuses every other API call', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/setup/status' })).json()).toEqual({ setupRequired: true, fromThisMachine: true, preparedDatabase: null });
    expect((await app.inject({ method: 'GET', url: '/api/setup/status', remoteAddress: '10.1.2.3' })).json()).toEqual({ setupRequired: true, fromThisMachine: false, preparedDatabase: null });

    const remote = await post('/api/setup/test-database', testServer(), '10.1.2.3');
    expect(remote.statusCode).toBe(403);
    expect(remote.json().code).toBe('SETUP_LOCAL_ONLY');

    const other = await app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });
    expect(other.statusCode).toBe(503);
    expect(other.json().code).toBe('SETUP_REQUIRED');
  });

  it('tests the SQL Server connection', async () => {
    const wrong = (await post('/api/setup/test-database', { ...testServer(), password: 'not-the-password' })).json<DatabaseCheck>();
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/Login failed/);

    const right = (await post('/api/setup/test-database', testServer())).json<DatabaseCheck>();
    expect(right).toMatchObject({ ok: true, databaseExists: false, hasBotreamData: false, userCount: 0 });
    expect(right.serverVersion).toMatch(/^\d+\./);

    const invalid = await post('/api/setup/test-database', { ...testServer(), host: 'srv\\SQLEXPRESS' });
    expect(invalid.statusCode).toBe(400);
  });

  it('creates the database, tables and administrator, writes the config and hands over', async () => {
    expect((await post('/api/setup/complete', { database: testServer() })).statusCode).toBe(400); // no admin yet

    const response = await post('/api/setup/complete', {
      database: testServer(),
      admin: { username: 'owner', email: 'owner@example.com', password: 'Setup-Passw0rd' },
    });
    expect(response.statusCode, response.body).toBe(200);
    const result = response.json<CompleteSetupResponse>();
    expect(result.agentRegistrationToken.length).toBeGreaterThanOrEqual(24);
    expect(Buffer.from(result.encryptionKey, 'base64')).toHaveLength(32);
    expect(onComplete).toHaveBeenCalledOnce();

    const config = readServerConfig(result.configPath);
    expect(config.DATABASE_URL).toContain(`database={${DATABASE}}`);
    expect(config.CREDENTIAL_ENCRYPTION_KEY).toBe(result.encryptionKey);
    expect(config.AGENT_REGISTRATION_TOKEN).toBe(result.agentRegistrationToken);
    expect(config.JWT_ACCESS_SECRET!.length).toBeGreaterThanOrEqual(32);
    expect(config.PORT).toBe('3456');
    expect(existsSync(`${result.configPath}.tmp`)).toBe(false);

    // The configured server starts and the new administrator can sign in.
    const server = await buildApp(loadEnv({ ...config, NODE_ENV: 'test', LOG_LEVEL: 'silent' }), { realtime: false, scheduler: false });
    try {
      const login = await server.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'owner', password: 'Setup-Passw0rd' } });
      expect(login.statusCode).toBe(200);
      expect(login.json().user.role).toBe('Admin');
      expect((await server.inject({ method: 'GET', url: '/api/setup/status' })).json()).toMatchObject({ setupRequired: false });
      // The administrator can look the agent token up again later.
      const token = await server.inject({
        method: 'GET',
        url: '/api/admin/agents/registration-token',
        headers: { authorization: `Bearer ${login.json().accessToken}` },
      });
      expect(token.json()).toEqual({ token: result.agentRegistrationToken });
    } finally {
      await server.close();
    }

    // Running the migrations again (the next server start) changes nothing.
    const prisma = createPrismaClient(config.DATABASE_URL!);
    try {
      expect(await applyMigrations(prisma)).toEqual({ applied: [], modified: [] });
      const rows = (await prisma.$queryRawUnsafe('SELECT COUNT(*) AS count FROM [_prisma_migrations] WHERE finished_at IS NOT NULL')) as { count: number }[];
      expect(rows[0]!.count).toBeGreaterThanOrEqual(5);
    } finally {
      await prisma.$disconnect();
    }
    expect(JSON.parse(readFileSync(result.configPath, 'utf8'))).not.toHaveProperty('SEED_ADMIN_PASSWORD');
  }, 120_000);

  it('recognises an existing Botream database and keeps its users', async () => {
    const check = (await post('/api/setup/test-database', testServer())).json<DatabaseCheck>();
    expect(check).toMatchObject({ ok: true, databaseExists: true, hasBotreamData: true, userCount: 1 });
    // Without a new admin the existing accounts are kept.
    const again = await post('/api/setup/complete', { database: testServer() });
    expect(again.statusCode, again.body).toBe(200);
  }, 120_000);

  it('uses the connection the server installer prepared, without ever showing its password', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'botream-setup-prepared-'));
    const prepared = databaseConnectionSchema.parse(testServer());
    writeServerConfig(join(dir, 'server.json'), { PORT: '3457', DATABASE_URL: buildDatabaseUrl(prepared) });
    const preparedApp = await buildSetupApp({ configPath: join(dir, 'server.json'), webRoot: null, logLevel: 'silent', onComplete: vi.fn() });
    try {
      const status = await preparedApp.inject({ method: 'GET', url: '/api/setup/status' });
      expect(status.json().preparedDatabase).toEqual({ host: prepared.host, port: prepared.port, database: DATABASE, username: prepared.username });
      expect(status.body).not.toContain(prepared.password);
      // Other machines do not even learn where the database is.
      expect((await preparedApp.inject({ method: 'GET', url: '/api/setup/status', remoteAddress: '10.1.2.3' })).json().preparedDatabase).toBeNull();

      const check = await preparedApp.inject({ method: 'POST', url: '/api/setup/test-prepared-database', remoteAddress: '127.0.0.1' });
      expect(check.json<DatabaseCheck>()).toMatchObject({ ok: true, databaseExists: true, hasBotreamData: true });

      const done = await preparedApp.inject({ method: 'POST', url: '/api/setup/complete', payload: {}, remoteAddress: '127.0.0.1' });
      expect(done.statusCode, done.body).toBe(200);
      const config = readServerConfig(join(dir, 'server.json'));
      expect(config).toMatchObject({ PORT: '3457', DATABASE_URL: buildDatabaseUrl(prepared) });
      expect(config.JWT_ACCESS_SECRET).toBeTruthy();

      // Set up before (keys in the config), now on a database without users: the keys are kept.
      const keys = { JWT_ACCESS_SECRET: 'kept-'.padEnd(48, 'j'), CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'), AGENT_REGISTRATION_TOKEN: 'kept-'.padEnd(32, 't') };
      writeServerConfig(join(dir, 'server.json'), { PORT: '3457', DATABASE_URL: buildDatabaseUrl(prepared), ...keys });
      const again = await preparedApp.inject({ method: 'POST', url: '/api/setup/complete', payload: {}, remoteAddress: '127.0.0.1' });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<CompleteSetupResponse>()).toMatchObject({ agentRegistrationToken: keys.AGENT_REGISTRATION_TOKEN, encryptionKey: keys.CREDENTIAL_ENCRYPTION_KEY });
      expect(readServerConfig(join(dir, 'server.json'))).toMatchObject(keys);
    } finally {
      await preparedApp.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('database URL', () => {
  it('reads back what it writes, also with ; and = in the password', () => {
    const connection = { host: 'sql01', port: 14330, database: 'Botream', username: 'botream', password: 'a;b=c}{'.replace(/[{}]/g, ''), trustServerCertificate: false };
    expect(parseDatabaseUrl(buildDatabaseUrl(connection))).toEqual(connection);
    expect(parseDatabaseUrl('sqlserver://srv\\SQLEXPRESS;database=x')).toBeNull();
    expect(parseDatabaseUrl('postgres://x')).toBeNull();
  });
});
