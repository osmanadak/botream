import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentInstallerDto } from '@task1/shared';

const AGENT_INSTALLER = /^Task1-Agent-(\d+)\.(\d+)\.(\d+)\.msi$/i;

function versionOf(name: string): number[] {
  return (AGENT_INSTALLER.exec(name) ?? []).slice(1).map(Number);
}

/** The newest Task1-Agent-x.y.z.msi in the downloads folder (put there by the server installer). */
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
