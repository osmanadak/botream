import { randomBytes } from 'node:crypto';
import type { CompleteSetupResponse, DatabaseCheck, DatabaseConnection, PreparedDatabase } from '@botream/shared';
import type { completeSetupRequestSchema } from '@botream/shared';
import type { z } from 'zod';
import { readServerConfig, writeServerConfig } from '../config/server-config.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { createPrismaClient } from '../prisma/client.js';
import { AppError } from '../utils/errors.js';
import { buildDatabaseUrl, parseDatabaseUrl, quoteIdentifier } from './database-url.js';
import { applyMigrations } from './migrator.js';
import { ensureAdmin, ensureBaseData } from './seed-data.js';

type CompleteSetup = z.output<typeof completeSetupRequestSchema>;

async function withClient<T>(url: string, use: (prisma: PrismaClient) => Promise<T>): Promise<T> {
  const prisma = createPrismaClient(url);
  try {
    return await use(prisma);
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

/** The single row of a one-row query. */
async function one<T>(query: Promise<unknown>): Promise<T> {
  const rows = (await query) as T[];
  if (rows.length === 0) throw new Error('The query returned no row');
  return rows[0]!;
}

/** The driver's message without the adapter's prefixes, e.g. "Login failed for user 'sa'." */
function connectionError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const reason = /Login failed[^\n]*|Failed to connect[^\n]*|getaddrinfo[^\n]*|ECONNREFUSED[^\n]*|ETIMEOUT[^\n]*|timeout[^\n]*/i.exec(message)?.[0] ?? message;
  return reason.slice(0, 300);
}

/**
 * First-run setup: checks the SQL Server connection, creates the database when needed, applies
 * the migrations, creates roles and the first administrator, and writes the server config with
 * freshly generated secrets.
 */
export class SetupService {
  constructor(private readonly configPath: string) {}

  async checkDatabase(connection: DatabaseConnection): Promise<DatabaseCheck> {
    try {
      return await withClient(buildDatabaseUrl(connection, 'master'), async (master) => {
        const { version } = await one<{ version: string }>(master.$queryRawUnsafe("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(128)) AS version"));
        const { id } = await one<{ id: number | null }>(master.$queryRawUnsafe('SELECT DB_ID(@P1) AS id', connection.database));
        if (id === null) return { ok: true, message: null, serverVersion: version, databaseExists: false, hasBotreamData: false, userCount: 0 };
        return withClient(buildDatabaseUrl(connection), async (database) => {
          const { hasUsers } = await one<{ hasUsers: number }>(
            database.$queryRawUnsafe("SELECT CASE WHEN OBJECT_ID(N'[dbo].[User]', N'U') IS NULL THEN 0 ELSE 1 END AS hasUsers"),
          );
          const userCount = hasUsers ? (await one<{ count: number }>(database.$queryRawUnsafe('SELECT COUNT(*) AS count FROM [dbo].[User]'))).count : 0;
          return { ok: true, message: null, serverVersion: version, databaseExists: true, hasBotreamData: hasUsers === 1, userCount };
        });
      });
    } catch (error) {
      return { ok: false, message: connectionError(error), serverVersion: null, databaseExists: false, hasBotreamData: false, userCount: 0 };
    }
  }

  /** The connection the server installer wrote into the config file, if any. */
  preparedConnection(): DatabaseConnection | null {
    const url = readServerConfig(this.configPath).DATABASE_URL;
    return url ? parseDatabaseUrl(url) : null;
  }

  /** What the wizard may show of the prepared connection: everything but the password. */
  preparedDatabase(): PreparedDatabase | null {
    const connection = this.preparedConnection();
    return connection ? { host: connection.host, port: connection.port, database: connection.database, username: connection.username } : null;
  }

  async checkPreparedDatabase(): Promise<DatabaseCheck> {
    const connection = this.preparedConnection();
    if (!connection) throw AppError.badRequest('The installer did not prepare a database connection');
    return this.checkDatabase(connection);
  }

  async complete(request: CompleteSetup): Promise<CompleteSetupResponse> {
    const connection = request.database ?? this.preparedConnection();
    if (!connection) throw AppError.badRequest('Enter the SQL Server connection');
    const check = await this.checkDatabase(connection);
    if (!check.ok) throw AppError.badRequest(`Cannot connect to SQL Server: ${check.message}`);
    if (!request.admin && check.userCount === 0) throw AppError.badRequest('Create the administrator account');

    if (!check.databaseExists) {
      await withClient(buildDatabaseUrl(connection, 'master'), (master) => master.$executeRawUnsafe(`CREATE DATABASE ${quoteIdentifier(connection.database)}`));
    }
    const databaseUrl = buildDatabaseUrl(connection);
    await withClient(databaseUrl, async (prisma) => {
      await applyMigrations(prisma);
      await ensureBaseData(prisma);
      if (request.admin) {
        const created = await ensureAdmin(prisma, request.admin);
        if (!created) throw AppError.conflict(`A user named '${request.admin.username}' already exists in this database`);
      }
    });

    // A configuration that already has its keys (set up before, now on a new database) keeps them:
    // vault passwords encrypted with the key stay readable and agents keep their token.
    const existing = readServerConfig(this.configPath);
    const encryptionKey = request.encryptionKey || existing.CREDENTIAL_ENCRYPTION_KEY || randomBytes(32).toString('base64');
    const agentRegistrationToken = existing.AGENT_REGISTRATION_TOKEN || randomBytes(32).toString('base64url');
    writeServerConfig(this.configPath, {
      // Keep what the installer or an administrator put there (e.g. PORT).
      ...existing,
      DATABASE_URL: databaseUrl,
      JWT_ACCESS_SECRET: existing.JWT_ACCESS_SECRET || randomBytes(48).toString('base64url'),
      CREDENTIAL_ENCRYPTION_KEY: encryptionKey,
      AGENT_REGISTRATION_TOKEN: agentRegistrationToken,
    });
    return { agentRegistrationToken, encryptionKey, configPath: this.configPath };
  }
}
