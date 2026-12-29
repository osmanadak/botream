import type { DatabaseConnection } from '@botream/shared';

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

/**
 * The connection in a URL written by {@link buildDatabaseUrl} (or by the server installer, which
 * uses the same format); null for anything else, e.g. a hand-written URL with a named instance.
 */
export function parseDatabaseUrl(url: string): DatabaseConnection | null {
  const match = /^sqlserver:\/\/([^:;/\\]+):(\d{1,5});(.*)$/i.exec(url.trim());
  if (!match) return null;
  const values = new Map<string, string>();
  for (const part of match[3]!.matchAll(/([A-Za-z]+)=(\{[^}]*\}|[^;]*)(?:;|$)/g)) {
    values.set(part[1]!.toLowerCase(), part[2]!.replace(/^\{(.*)\}$/, '$1'));
  }
  const database = values.get('database');
  const username = values.get('user') ?? values.get('username');
  const password = values.get('password');
  if (!database || !username || password === undefined) return null;
  return {
    host: match[1]!,
    port: Number(match[2]),
    database,
    username,
    password,
    trustServerCertificate: values.get('trustservercertificate')?.toLowerCase() !== 'false',
  };
}

/** A database name as a T-SQL identifier ([name]); the schema already allows only safe names. */
export function quoteIdentifier(name: string): string {
  return `[${name.replace(/]/g, ']]')}]`;
}
