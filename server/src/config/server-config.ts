import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Settings written by the first-run setup (database, secrets). Environment variables and
 * server/.env still win, so development keeps working unchanged.
 */
export interface ServerConfigFile {
  DATABASE_URL?: string;
  JWT_ACCESS_SECRET?: string;
  CREDENTIAL_ENCRYPTION_KEY?: string;
  AGENT_REGISTRATION_TOKEN?: string;
  PORT?: string;
}

/**
 * TASK1_CONFIG, or %ProgramData%\Botream\Server\server.json on Windows (~/.botream/server.json
 * elsewhere). Its own folder, because the installer locks it down and an agent on the same machine
 * keeps its settings in %ProgramData%\Botream.
 */
export function serverConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.TASK1_CONFIG) return env.TASK1_CONFIG;
  const path =
    process.platform === 'win32' ? join(env.ProgramData ?? 'C:\\ProgramData', 'Botream', 'Server', 'server.json') : join(homedir(), '.botream', 'server.json');
  // A server set up under the product's earlier name (and not moved by the installed service host) keeps its settings.
  const legacy = process.platform === 'win32' ? join(env.ProgramData ?? 'C:\\ProgramData', 'Robira', 'Server', 'server.json') : join(homedir(), '.robira', 'server.json');
  return !existsSync(path) && existsSync(legacy) ? legacy : path;
}

export function readServerConfig(path: string): ServerConfigFile {
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null) return {};
  // Only string values; anything else in the file is ignored.
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === 'string')) as ServerConfigFile;
}

/** Writes atomically (temp file + rename), so a crash never leaves half a config behind. */
export function writeServerConfig(path: string, config: ServerConfigFile): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  renameSync(temp, path);
}

/** The environment the server runs with: the config file, overridden by real environment variables. */
export function withServerConfig(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...readServerConfig(serverConfigPath(env)), ...env };
}

/** What setup must provide before the server can start normally. */
export const REQUIRED_SETTINGS = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'CREDENTIAL_ENCRYPTION_KEY'] as const;

export function needsSetup(env: NodeJS.ProcessEnv): boolean {
  return REQUIRED_SETTINGS.some((key) => !env[key]);
}
