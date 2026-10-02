import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '../generated/prisma/client.js';

/**
 * src/prisma/migrations when running from source, dist/prisma/migrations in a build (the build
 * copies them), or MIGRATIONS_DIR.
 */
export function migrationsDir(configured = process.env.MIGRATIONS_DIR): string {
  return configured ?? fileURLToPath(new URL('../prisma/migrations', import.meta.url));
}

interface Migration {
  name: string;
  sql: string;
  checksum: string;
}

export interface MigrationResult {
  applied: string[];
  /** Applied earlier but the file has changed since (Prisma calls this a modified migration). */
  modified: string[];
}

function readMigrations(dir: string): Migration[] {
  if (!existsSync(dir)) throw new Error(`Migrations folder not found: ${dir}`);
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, 'migration.sql')))
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const bytes = readFileSync(join(dir, name, 'migration.sql'));
      // A byte order mark (editors on Windows add one) is not T-SQL: SQL Server rejects the batch.
      return { name, sql: bytes.toString('utf8').replace(/^\uFEFF/, ''), checksum: createHash('sha256').update(bytes).digest('hex') };
    });
}

/** Prisma's own bookkeeping table, so `prisma migrate` sees the same state. */
const CREATE_MIGRATIONS_TABLE = `
IF OBJECT_ID(N'[dbo].[_prisma_migrations]', N'U') IS NULL
CREATE TABLE [dbo].[_prisma_migrations] (
  [id] VARCHAR(36) NOT NULL PRIMARY KEY,
  [checksum] VARCHAR(64) NOT NULL,
  [finished_at] DATETIMEOFFSET NULL,
  [migration_name] NVARCHAR(250) NOT NULL,
  [logs] NVARCHAR(MAX) NULL,
  [rolled_back_at] DATETIMEOFFSET NULL,
  [started_at] DATETIMEOFFSET NOT NULL DEFAULT GETDATE(),
  [applied_steps_count] INT NOT NULL DEFAULT 0
)`;

/**
 * Applies the pending migrations in order, like `prisma migrate deploy`, without needing the
 * Prisma CLI at run time (one component less in the installed server). Each migration file is
 * one T-SQL batch with its own transaction; a failed one is recorded with its error and stops
 * the run, as Prisma does.
 */
export async function applyMigrations(prisma: PrismaClient, dir = migrationsDir()): Promise<MigrationResult> {
  const migrations = readMigrations(dir);
  await prisma.$executeRawUnsafe(CREATE_MIGRATIONS_TABLE);
  const rows = (await prisma.$queryRawUnsafe(
    'SELECT [migration_name], [checksum], [finished_at], [rolled_back_at] FROM [dbo].[_prisma_migrations]',
  )) as { migration_name: string; checksum: string; finished_at: Date | null; rolled_back_at: Date | null }[];

  const failed = rows.find((row) => row.finished_at === null && row.rolled_back_at === null);
  if (failed) {
    throw new Error(`Migration ${failed.migration_name} failed earlier and must be resolved first (see the logs column of _prisma_migrations)`);
  }
  const done = new Map(rows.filter((row) => row.finished_at !== null).map((row) => [row.migration_name, row.checksum]));

  const result: MigrationResult = { applied: [], modified: [] };
  for (const migration of migrations) {
    const appliedChecksum = done.get(migration.name);
    if (appliedChecksum !== undefined) {
      if (appliedChecksum !== migration.checksum) result.modified.push(migration.name);
      continue;
    }
    const id = randomUUID();
    await prisma.$executeRawUnsafe(
      'INSERT INTO [dbo].[_prisma_migrations] ([id], [checksum], [migration_name], [started_at], [applied_steps_count]) VALUES (@P1, @P2, @P3, SYSDATETIMEOFFSET(), 0)',
      id,
      migration.checksum,
      migration.name,
    );
    try {
      await prisma.$executeRawUnsafe(migration.sql);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await prisma.$executeRawUnsafe('UPDATE [dbo].[_prisma_migrations] SET [logs] = @P1 WHERE [id] = @P2', message, id);
      throw new Error(`Migration ${migration.name} failed: ${message}`);
    }
    await prisma.$executeRawUnsafe(
      'UPDATE [dbo].[_prisma_migrations] SET [finished_at] = SYSDATETIMEOFFSET(), [applied_steps_count] = 1 WHERE [id] = @P1',
      id,
    );
    result.applied.push(migration.name);
  }
  return result;
}
