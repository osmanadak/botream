import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { taskFromDsl } from '../support/editor';
import { api, expect, test, tokenFor } from '../support/fixtures';

/**
 * One real run end to end: the headless .NET agent (agent/src/Botream.Agent, built in Debug)
 * connects to the browser-test API, and a task using a formula, switch, continue on error and the
 * task error handler runs on it; the run and its log are checked in the web app.
 * Skipped when the agent has not been built (dotnet build agent/Botream.Agent.sln).
 */
const AGENT_EXE = path.join(process.cwd(), 'agent', 'src', 'Botream.Agent', 'bin', 'Debug', 'net8.0-windows10.0.19041.0', 'Botream.Agent.exe');
const AGENT_NAME = 'E2E-Real-Agent';

function registrationToken(): string {
  const env = readFileSync(path.join(process.cwd(), 'server', '.env'), 'utf8');
  const line = env.split(/\r?\n/).find((entry) => entry.startsWith('AGENT_REGISTRATION_TOKEN='));
  if (!line) throw new Error('AGENT_REGISTRATION_TOKEN is not set in server/.env');
  return line.slice('AGENT_REGISTRATION_TOKEN='.length).trim().replace(/^["']|["']$/g, '');
}

/** The token as the agent stores it: DPAPI for the current Windows user (see AgentSettingsStore). */
function protectToken(token: string): string {
  const script =
    "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($env:E2E_AGENT_TOKEN), [Text.Encoding]::UTF8.GetBytes('Task1.Agent.RegistrationToken'), 'CurrentUser'))";
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { env: { ...process.env, E2E_AGENT_TOKEN: token }, encoding: 'utf8' }).trim();
}

test.skip(process.platform !== 'win32' || !existsSync(AGENT_EXE), 'The agent is not built (dotnet build agent/Botream.Agent.sln)');

test('a real agent runs a task with a formula, switch, continue on error and the error handler', async ({ adminPage: page }) => {
  test.setTimeout(150_000);
  const token = await tokenFor('admin');
  const folder = mkdtempSync(path.join(os.tmpdir(), 'botream-e2e-agent-'));
  const settings = path.join(folder, 'agent.json');
  writeFileSync(
    settings,
    JSON.stringify({ ServerUrl: 'http://localhost:3200', AgentName: AGENT_NAME, MachineKey: `E2E${Date.now()}`.padEnd(48, '0'), StartWithWindows: false, Unattended: false, ProtectedToken: protectToken(registrationToken()) }),
  );

  let agent: ChildProcess | null = null;
  let output = '';
  try {
    agent = spawn(AGENT_EXE, ['--settings', settings], { cwd: path.dirname(AGENT_EXE), windowsHide: true });
    agent.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
    agent.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));

    await expect
      .poll(
        async () => {
          const agents = await api<{ name: string; status: string; approvalStatus: string }[]>('GET', '/api/agents', token);
          return agents.find((entry) => entry.name === AGENT_NAME && entry.status === 'Online' && entry.approvalStatus === 'Approved') !== undefined;
        },
        { timeout: 60_000, message: `the agent did not come online:\n${output}` },
      )
      .toBe(true);
    // A workstation agent is used by its owner: "any available agent" never picks someone else's.
    const me = await api<{ id: number }>('GET', '/api/auth/me', token);
    const agentId = (await api<{ id: number; name: string }[]>('GET', '/api/agents', token)).find((entry) => entry.name === AGENT_NAME)!.id;
    await api('PUT', `/api/admin/agents/${agentId}/access`, token, { ownerUserId: me.id });

    const name = `E2E real run ${Date.now() % 1_000_000}`;
    const id = await taskFromDsl(
      token,
      name,
      [
        'set --name:amount --type:number --value:40',
        'set --name:gross --type:number --value:"=$amount$ * 1.5"',
        'set --name:status --type:string --value:approved',
        'log --message:"Gross is $gross$"',
        'switch --value:"=upper($status$)"',
        'case --value:REJECTED',
        'log --message:"Went to the wrong case"',
        'case --value:APPROVED',
        'log --message:"Case APPROVED ran"',
        'default',
        'log --message:"Went to default"',
        'endswitch',
        'file --action:read --path:"C:\\botream-e2e-missing\\nothing.txt" --output:content --onerror:continue --errorto:softError',
        'log --message:"Went on after: $softError.Message$"',
        'throw --message:"Planned failure"',
        'log --message:"Never written"',
        'onerror --error:err --then:complete',
        'log --message:"Handled: $err.Message$"',
        'endonerror',
      ].join('\n'),
    );

    // Run it from the editor's Run dialog, on the real agent.
    await page.goto(`/tasks/${id}`);
    await page.getByRole('button', { name: /^caret-right Run$/ }).click();
    const dialog = page.getByRole('dialog', { name: `Run ${name}` });
    await expect(dialog.getByText(/Any available agent \(1 online\)/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(page.getByText(`${name} completed`)).toBeVisible({ timeout: 60_000 });

    const executions = await api<{ items: { id: string; status: string; taskId: number }[] }>('GET', '/api/executions?pageSize=20', token);
    const run = executions.items.find((entry) => entry.taskId === id && entry.status === 'Completed');
    expect(run, 'a completed run').toBeDefined();
    const logs = await api<{ items?: { message: string }[] } | { message: string }[]>('GET', `/api/executions/${run!.id}/logs`, token);
    const messages = (Array.isArray(logs) ? logs : (logs.items ?? [])).map((entry) => entry.message).join('\n');
    expect(messages).toContain('Gross is 60');
    expect(messages).toContain('Case APPROVED ran');
    expect(messages).not.toContain('Went to the wrong case');
    expect(messages).not.toContain('Went to default');
    expect(messages).toMatch(/Went on after: \S.*nothing\.txt/);
    expect(messages).toContain('Handled: Planned failure');
    expect(messages).not.toContain('Never written');

    // The run's page shows the same log.
    await page.goto(`/executions/${run!.id}`);
    await expect(page.getByText('Handled: Planned failure').first()).toBeVisible();
  } finally {
    agent?.kill();
    rmSync(folder, { recursive: true, force: true });
  }
});
