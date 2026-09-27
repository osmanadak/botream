// Copies only the files the server really loads at run time (traced from dist/index.js with
// @vercel/nft) from a `pnpm deploy` output into the installer's staging folder. The deploy output
// holds every production dependency, including the Prisma CLI and its tooling (hundreds of MB)
// that @prisma/client pulls in as a peer but the running server never touches.
//
// Usage: node installer/scripts/trace-server.mjs <deploy folder> <target folder>
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { nodeFileTrace } from '@vercel/nft';

const [source, target] = process.argv.slice(2).map((path) => resolve(path));
if (!source || !target) {
  console.error('Usage: node trace-server.mjs <deploy folder> <target folder>');
  process.exit(2);
}

const entry = join(source, 'dist', 'index.js');
const { fileList, warnings } = await nodeFileTrace([entry], { base: source, processCwd: join(source, 'dist') });

// Loaded by path at run time, which tracing cannot see.
const always = ['package.json'];
const migrations = join(source, 'dist', 'prisma', 'migrations');
if (existsSync(migrations)) {
  for (const name of readdirSync(migrations, { recursive: true })) {
    if (statSync(join(migrations, name)).isFile()) always.push(relative(source, join(migrations, name)));
  }
}

rmSync(target, { recursive: true, force: true });
let bytes = 0;
const files = new Set([...fileList, ...always]);
for (const file of files) {
  const from = join(source, file);
  if (!existsSync(from) || !statSync(from).isFile()) continue;
  const to = join(target, file);
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
  bytes += statSync(from).size;
}
// Optional native addons, browser-only imports of swagger-ui and the like cannot be resolved; that
// is expected. Set TRACE_VERBOSE=1 to review them.
if (process.env.TRACE_VERBOSE === '1') {
  for (const warning of warnings) console.warn(`trace: ${warning.message.split('\n')[0]}`);
} else if (warnings.size > 0) {
  console.log(`${warnings.size} unresolved optional imports (TRACE_VERBOSE=1 lists them)`);
}
console.log(`Staged ${files.size} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, into ${target}`);
