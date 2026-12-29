import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentInstallerDto } from '@botream/shared';
import { UPDATE_SIGNING_PUBLIC_KEY, verifyUpdateSignature } from './agent-update-signature.js';

const AGENT_INSTALLER = /^Botream-Agent-(\d+)\.(\d+)\.(\d+)\.msi$/i;

function versionOf(name: string): number[] {
  return (AGENT_INSTALLER.exec(name) ?? []).slice(1).map(Number);
}

/** The newest Botream-Agent-x.y.z.msi in the downloads folder (put there by the server installer). */
export async function findAgentInstaller(downloadsDir: string | null): Promise<AgentInstallerDto | null> {
  if (!downloadsDir) return null;
  let names: string[];
  try {
    names = await readdir(downloadsDir);
  } catch {
    return null;
  }
  const newest = names
    .filter((name) => AGENT_INSTALLER.test(name))
    .sort((a, b) => {
      const [x, y] = [versionOf(a), versionOf(b)];
      return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!;
    })[0];
  if (!newest) return null;
  const { size } = await stat(join(downloadsDir, newest));
  return { fileName: newest, version: versionOf(newest).join('.'), url: `/downloads/${encodeURIComponent(newest)}`, sizeBytes: size };
}

/** Compound File header: every MSI starts with it. */
const MSI_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/**
 * The name an uploaded installer must have and its signature (the `.sig` the build made next to
 * it, tools/Botream.UpdateSigner), or why it is refused. Agents run it as LocalSystem: only
 * packages from the build machine are accepted, whoever uploads them.
 */
export function checkInstallerUpload(fileName: string, content: Buffer, signature: string | null | undefined, publicKeyPem = UPDATE_SIGNING_PUBLIC_KEY): string | null {
  if (!AGENT_INSTALLER.test(fileName)) return 'The file must be named Botream-Agent-<major>.<minor>.<patch>.msi';
  if (content.length < 1024 || !content.subarray(0, 8).equals(MSI_MAGIC)) return 'The file is not a Windows Installer package (.msi)';
  const sha256 = createHash('sha256').update(content).digest('hex');
  if (!verifyUpdateSignature(signature, { fileName, version: versionOf(fileName).join('.'), sha256, sizeBytes: content.length }, publicKeyPem)) {
    return "The installer's signature is missing or not valid: upload the .msi together with its .sig file from the same build";
  }
  return null;
}

/**
 * Puts a new agent installer and its signature where agents and administrators download them
 * (atomically: written next to them first, the signature before the package). Replaces a file of
 * the same version; older versions stay for the record.
 */
export async function saveAgentInstaller(downloadsDir: string, fileName: string, content: Buffer, signature: string, publicKeyPem = UPDATE_SIGNING_PUBLIC_KEY): Promise<AgentInstallerDto> {
  const problem = checkInstallerUpload(fileName, content, signature, publicKeyPem);
  if (problem) throw new Error(problem);
  await mkdir(downloadsDir, { recursive: true });
  const target = join(downloadsDir, fileName);
  await writeFile(`${target}.sig.uploading`, `${signature.trim()}\n`);
  await rename(`${target}.sig.uploading`, `${target}.sig`);
  await writeFile(`${target}.uploading`, content);
  await rename(`${target}.uploading`, target);
  return { fileName, version: versionOf(fileName).join('.'), url: `/downloads/${encodeURIComponent(fileName)}`, sizeBytes: content.length };
}

/** The signature next to an installer (`<file>.sig`), or null when there is none. */
export async function readInstallerSignature(downloadsDir: string, fileName: string): Promise<string | null> {
  try {
    return (await readFile(join(downloadsDir, `${fileName}.sig`), 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

/** SHA-256 of the installers, computed once per file version (name, size, modification time). */
export class AgentInstallerHashes {
  private readonly cache = new Map<string, Promise<string>>();

  constructor(private readonly downloadsDir: string) {}

  async sha256(installer: AgentInstallerDto): Promise<string> {
    const path = join(this.downloadsDir, installer.fileName);
    const { mtimeMs, size } = await stat(path);
    const key = `${installer.fileName}|${size}|${mtimeMs}`;
    let hash = this.cache.get(key);
    if (!hash) {
      hash = new Promise<string>((resolve, reject) => {
        const digest = createHash('sha256');
        createReadStream(path)
          .on('data', (chunk) => digest.update(chunk))
          .on('end', () => resolve(digest.digest('hex')))
          .on('error', reject);
      });
      hash.catch(() => this.cache.delete(key));
      this.cache.set(key, hash);
    }
    return hash;
  }
}
