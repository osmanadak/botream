// Builds a workspace package only when a file of it is newer than its build output:
//   node scripts/build-if-stale.mjs <package dir> <output file in the package>
// Used before steps that read built files (pnpm docs:shots), so an unchanged package costs nothing.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const [packageDir, outputFile] = process.argv.slice(2);
if (!packageDir || !outputFile) throw new Error('Usage: node scripts/build-if-stale.mjs <package dir> <output file>');
const packagePath = join(root, packageDir);
const outputPath = join(packagePath, outputFile);
const outputDir = join(packagePath, outputFile.split(/[\\/]/)[0]);
const SKIPPED = new Set(['node_modules', '.turbo']);

/** The newest change time of the package's own files (not its output folder). */
function newestSource(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (SKIPPED.has(entry.name) || path === outputDir) continue;
    newest = Math.max(newest, entry.isDirectory() ? newestSource(path) : statSync(path).mtimeMs);
  }
  return newest;
}

if (existsSync(outputPath) && statSync(outputPath).mtimeMs >= newestSource(packagePath)) {
  console.log(`${packageDir}: up to date`);
} else {
  console.log(`${packageDir}: building (${relative(root, outputPath)} is missing or older than the sources)`);
  execSync('pnpm build', { cwd: packagePath, stdio: 'inherit' });
}
