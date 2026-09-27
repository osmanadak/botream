import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findAgentInstaller } from '../../server/src/routes/agents.js';

describe('agent installer download', () => {
  let dir: string | null = null;

  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('finds the newest agent MSI by version and ignores other files', async () => {
    dir = mkdtempSync(join(tmpdir(), 'task1-downloads-'));
    for (const name of ['Task1-Agent-0.9.0.msi', 'Task1-Agent-0.10.2.msi', 'Task1-Agent-0.10.10.msi', 'Task1-Server-9.0.0.msi', 'notes.txt']) {
      writeFileSync(join(dir, name), 'x'.repeat(5));
    }
    expect(await findAgentInstaller(dir)).toEqual({ fileName: 'Task1-Agent-0.10.10.msi', url: '/downloads/Task1-Agent-0.10.10.msi', sizeBytes: 5 });
  });

  it('offers nothing without a downloads folder', async () => {
    expect(await findAgentInstaller(null)).toBeNull();
    expect(await findAgentInstaller(join(tmpdir(), 'task1-no-such-folder'))).toBeNull();
  });
});
