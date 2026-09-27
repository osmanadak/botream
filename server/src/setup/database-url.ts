import type { DatabaseConnection } from '@task1/shared';

/**
 * A Prisma SQL Server URL for the given connection. Values are wrapped in braces so `;` and `=`
 * in passwords are safe (the schema rejects `{` and `}`, which braces cannot carry).
 */
export function buildDatabaseUrl(connection: DatabaseConnection, database = connection.database): string {
  const value = (text: string) => `{${text}}`;
  return [
    `sqlserver://${connection.host}:${connection.port}`,
    `database=${value(database)}`,
    `user=${value(connection.username)}`,
    `password=${value(connection.password)}`,
    'encrypt=true',
    `trustServerCertificate=${connection.trustServerCertificate}`,
  ].join(';');
}

/** A database name as a T-SQL identifier ([name]); the schema already allows only safe names. */
export function quoteIdentifier(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}
