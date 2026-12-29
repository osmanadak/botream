import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentInstallerHashes, findAgentInstaller } from '../../server/src/services/agent-installer.js';

describe('agent installer download', () => {
  let dir: string | null = null;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('finds the newest agent MSI by version and ignores other files', async () => {
    dir = mkdtempSync(join(tmpdir(), 'botream-downloads-'));
    for (const name of ['Botream-Agent-0.9.0.msi', 'Botream-Agent-0.10.2.msi', 'Botream-Agent-0.10.10.msi', 'Botream-Server-9.0.0.msi', 'notes.txt']) {
      writeFileSync(join(dir, name), 'x'.repeat(5));
    }
    expect(await findAgentInstaller(dir)).toEqual({ fileName: 'Botream-Agent-0.10.10.msi', version: '0.10.10', url: '/downloads/Botream-Agent-0.10.10.msi', sizeBytes: 5 });
  });

  it('hashes the installer once per file version', async () => {
    dir = mkdtempSync(join(tmpdir(), 'botream-downloads-'));
    writeFileSync(join(dir, 'Botream-Agent-1.0.0.msi'), 'abc');
    const hashes = new AgentInstallerHashes(dir);
    const installer = (await findAgentInstaller(dir))!;
    expect(await hashes.sha256(installer)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    writeFileSync(join(dir, 'Botream-Agent-1.0.0.msi'), 'abcd');
    utimesSync(join(dir, 'Botream-Agent-1.0.0.msi'), new Date(), new Date(Date.now() + 5000));
    expect(await hashes.sha256((await findAgentInstaller(dir))!)).toBe('88d4266fd4e6338d13b845fcf289579d209c897823b9217da3e161936f031589');
  });

  it('offers nothing without a downloads folder', async () => {
    expect(await findAgentInstaller(null)).toBeNull();
    expect(await findAgentInstaller(join(tmpdir(), 'botream-no-such-folder'))).toBeNull();
  });
});
