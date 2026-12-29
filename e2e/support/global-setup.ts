import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../server');

/** Resets the test database (runs through tsx so the server code loads from TypeScript source). */
export default function globalSetup(): void {
  execSync('npx tsx --conditions=@botream/source ../e2e/support/seed.ts', { cwd: SERVER_DIR, stdio: 'inherit' });
}
