// Packs the built Botream extension (extension/dist) for distribution:
//   <out>/botream-extension-<version>.crx  signed with the extension key; the Botream server hosts it
//                                         for Chrome/Edge policy installs (/extension/update.xml)
//   <out>/extension.json                  { id, version, file } read by the server
//   <zipDir>/botream-extension-<version>.zip  what to upload to the Chrome Web Store
// The extension id derives from the key: keep the .pem safe, a new key means a new id.
//
// Usage: node installer/scripts/pack-extension.mjs <extension dist> <key.pem> <out> [zipDir]
//        node installer/scripts/pack-extension.mjs --id <key.pem>
import { createHash, createPublicKey } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import crx3 from 'crx3';

/** Chrome's extension id: the first 128 bits of the SHA-256 of the public key, as letters a-p. */
export function extensionId(pemPath) {
  const der = createPublicKey(readFileSync(pemPath)).export({ type: 'spki', format: 'der' });
  const hex = createHash('sha256').update(der).digest('hex').slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join('');
}

const args = process.argv.slice(2);
if (args[0] === '--id') {
  console.log(extensionId(resolve(args[1])));
  process.exit(0);
}

const [dist, key, out, zipDir] = args.map((path) => (path ? resolve(path) : path));
if (!dist || !key || !out) {
  console.error('Usage: node pack-extension.mjs <extension dist> <key.pem> <out> [zipDir]');
  process.exit(2);
}

const { version } = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'));
const file = `botream-extension-${version}.crx`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
if (zipDir) mkdirSync(zipDir, { recursive: true });

await crx3([join(dist, 'manifest.json')], {
  keyPath: key,
  crxPath: join(out, file),
  ...(zipDir ? { zipPath: join(zipDir, `botream-extension-${version}.zip`) } : {}),
});
const id = extensionId(key);
writeFileSync(join(out, 'extension.json'), JSON.stringify({ id, version, file }, null, 2));
console.log(`Packed ${file} (id ${id})`);
