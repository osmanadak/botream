/**
 * Puts the installers of the current version (root package.json) into website/downloads for the
 * site's Download section: copies Botream-Server-<v>.msi and Botream-Agent-<v>.msi from
 * installer/out, removes older ones, writes downloads/latest.json (file, size, SHA-256) and the
 * same version and sizes into index.html (shown when latest.json cannot be read).
 *
 *   pnpm site:downloads      after installer/build-agent.ps1 and installer/build-server.ps1
 *
 * The MSI files are not committed (.gitignore); upload website/downloads with the rest of the site.
 */
import { createHash } from 'node:crypto';
import { createReadStream, copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const outDir = join(root, 'installer/out');
const downloadsDir = join(root, 'website/downloads');
const pagePath = join(root, 'website/index.html');

const PACKAGES = [
  { key: 'server', prefix: 'Botream-Server-' },
  { key: 'agent', prefix: 'Botream-Agent-' },
];

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

const latest = { version };
let page = readFileSync(pagePath, 'utf8');
for (const { key, prefix } of PACKAGES) {
  const fileName = `${prefix}${version}.msi`;
  const source = join(outDir, fileName);
  if (!existsSync(source)) throw new Error(`${fileName} is not in installer/out; build the installers first`);
  for (const old of readdirSync(downloadsDir).filter((name) => name.startsWith(prefix) && name.endsWith('.msi') && name !== fileName)) {
    rmSync(join(downloadsDir, old));
    console.log(`Removed ${old}`);
  }
  const target = join(downloadsDir, fileName);
  copyFileSync(source, target);
  const sizeBytes = statSync(target).size;
  latest[key] = { fileName, version, sizeBytes, sha256: await sha256(target) };
  console.log(`${fileName} (${Math.round(sizeBytes / 1048576)} MB)`);

  // The page's own text, for visitors whose browser cannot read latest.json.
  const card = new RegExp(`(<div class="dl reveal" data-download="${key}">[\\s\\S]*?</a>)`);
  const match = page.match(card);
  if (!match) throw new Error(`No download card for ${key} in index.html`);
  const updated = match[1]
    .replace(/(<span data-dl-version>)[^<]*/, `$1${version}`)
    .replace(/(<span data-dl-size>)[^<]*/, `$1${Math.round(sizeBytes / 1048576)} MB`)
    .replace(new RegExp(`downloads/${prefix}[^"]*\\.msi`), `downloads/${fileName}`);
  page = page.replace(match[1], updated);
}
writeFileSync(join(downloadsDir, 'latest.json'), `${JSON.stringify(latest, null, 2)}\n`);
writeFileSync(pagePath, page);
console.log(`website/downloads/latest.json: ${version}`);
