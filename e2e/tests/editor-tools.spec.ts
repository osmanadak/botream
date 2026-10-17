import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { expect, test } from '../support/fixtures';

/**
 * Editor tools that work through the agent, against a fake agent: marking the screen area of a
 * screen-change wait, and debugging (a breakpoint set in the blocks editor reaches the agent, the
 * stop shows in the editor with the variables, and F10 goes on to the end).
 */
const API = 'http://localhost:3200';
const PASSWORD = 'Passw0rd-Test';

interface FakeSocket {
  on(event: string, handler: (...args: never[]) => void): void;
  once(event: string, handler: (...args: never[]) => void): void;
  emitWithAck(event: string, payload: unknown): Promise<unknown>;
  disconnect(): void;
}

// The browser tests have no socket.io client of their own; the web client's copy is used.
const { io } = createRequire(path.join(process.cwd(), 'client', 'package.json'))('socket.io-client') as {
  io: (url: string, options: object) => FakeSocket;
};

function agentToken(): string {
  const env = readFileSync(path.join(process.cwd(), 'server', '.env'), 'utf8');
  const line = env.split(/\r?\n/).find((entry) => entry.startsWith('AGENT_REGISTRATION_TOKEN='));
  if (!line) throw new Error('AGENT_REGISTRATION_TOKEN is not set in server/.env');
  return line.slice('AGENT_REGISTRATION_TOKEN='.length).trim().replace(/^["']|["']$/g, '');
}

async function api<T>(method: string, url: string, token: string | null, body?: object): Promise<T> {
  const response = await fetch(`${API}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
  return (await response.json()) as T;
}

test('with several agents online, a capture preselects the agent last used in this browser', async ({ adminPage: page }) => {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username: 'admin', password: PASSWORD });
  const task = await api<{ id: number }>('POST', '/api/tasks', accessToken, { name: `E2E capture agent ${Date.now()}` });
  await api('POST', `/api/tasks/${task.id}/versions`, accessToken, {
    baseVersionNumber: null,
    commands: [{ id: 'w', type: 'wait', params: { type: 'screenchange' } }],
  });
  const agent = (id: number, name: string) => ({
    id,
    name,
    machineName: name,
    ipAddress: null,
    osVersion: null,
    agentVersion: '0.1.12',
    status: 'Online',
    lastHeartbeatAt: null,
    approvalStatus: 'Approved',
    currentExecution: null,
    canWake: false,
    mode: 'workstation',
    owner: null,
    allowCapture: true,
    identity: 'secured',
  });
  await page.route('**/api/agents', (route) => route.fulfill({ json: [agent(901, 'PC-ONE'), agent(902, 'PC-TWO')] }));
  await page.route('**/api/captures/region', (route) =>
    route.fulfill({ status: 409, json: { statusCode: 409, code: 'CONFLICT', message: 'Several agents are online: choose the one on your computer' } }),
  );
  await page.addInitScript(() => localStorage.setItem('botream.computerAgent', '902'));

  await page.goto(`/tasks/${task.id}`);
  await page.locator('[data-row-id="w"]').click();
  await page.getByRole('button', { name: 'Mark area' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Several agents are online. Choose the one on this computer:')).toBeVisible();
  await expect(dialog.locator('.ant-select-selection-item')).toHaveText('PC-TWO (PC-TWO)');
  await expect(dialog.getByRole('button', { name: 'Start capture' })).toBeEnabled();
});

test('marks the area to watch for a screen change', async ({ adminPage: page }) => {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username: 'admin', password: PASSWORD });
  const task = await api<{ id: number }>('POST', '/api/tasks', accessToken, { name: `E2E area ${Date.now()}` });
  await api('POST', `/api/tasks/${task.id}/versions`, accessToken, {
    baseVersionNumber: null,
    commands: [{ id: 'w', type: 'wait', params: { type: 'screenchange' } }],
  });

  // The fake agent "marks" an area inside Notepad.
  const agent = io(`${API}/agents`, {
    auth: { token: agentToken(), machineKey: `e2e-area-agent-${Date.now()}`.padEnd(24, '0'), name: 'E2E-Area-Agent', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  agent.on('capture:region:start', (payload: { captureId: string }, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    void agent.emitWithAck('capture:region:result', {
      captureId: payload.captureId,
      status: 'captured',
      message: null,
      region: {
        x: 12,
        y: 60,
        width: 320,
        height: 90,
        screen: { x: 212, y: 160, width: 320, height: 90 },
        window: { title: 'Untitled - Notepad', path: 'C:\\Windows\\notepad.exe', processName: 'notepad' },
        windowSource: 'detected',
      },
    });
  });
  await new Promise<void>((resolve, reject) => {
    agent.once('connect', () => resolve());
    agent.once('connect_error', (error: Error) => reject(error));
  });

  try {
    await page.goto(`/tasks/${task.id}`);
    await page.locator('[data-row-id="w"]').click();
    await expect(page.getByText('Watching the whole screen')).toBeVisible();

    await page.getByRole('button', { name: 'Mark area' }).click();
    await expect(page.getByText('Captured a 320 × 90 area in Untitled - Notepad')).toBeVisible();
    await expect(page.getByText('320 × 90', { exact: true })).toBeVisible();
    await expect(page.getByText('px at 12, 60 of the window')).toBeVisible();
    // The window under the area became a window variable.
    await expect(page.getByText(/Added window variable \$window1\$/)).toBeVisible();
    await expect(page.locator('input[value="$window1$"]')).toBeVisible();

    await page.getByRole('button', { name: 'Clear' }).click();
    await expect(page.getByText('Watching the whole window')).toBeVisible();
  } finally {
    agent.disconnect();
  }
});

test('debugs a task: breakpoint, stop with variables, step to the end', async ({ adminPage: page }) => {
  const { accessToken } = await api<{ accessToken: string }>('POST', '/api/auth/login', null, { username: 'admin', password: PASSWORD });
  const name = `E2E debug ${Date.now()}`;
  const task = await api<{ id: number }>('POST', '/api/tasks', accessToken, { name });
  await api('POST', `/api/tasks/${task.id}/versions`, accessToken, {
    baseVersionNumber: null,
    commands: [
      { id: 'a', type: 'set', params: { name: 'total', type: 'number', value: '5' } },
      {
        id: 'b',
        type: 'try',
        params: {},
        body: [{ id: 'c', type: 'log', params: { message: 'inside the try' } }],
        branches: [
          { id: 'd', type: 'catch', params: {}, body: [] },
          { id: 'f', type: 'finally', params: {}, body: [{ id: 'g', type: 'log', params: { message: 'cleanup' } }] },
        ],
      },
    ],
  });

  // The fake agent stops at the first breakpoint and finishes on the next debug command.
  const received: { breakpoints?: string[]; actions: unknown[] } = { actions: [] };
  const agent = io(`${API}/agents`, {
    auth: { token: agentToken(), machineKey: `e2e-debug-agent-${Date.now()}`.padEnd(24, '0'), name: 'E2E-Debug-Agent', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  agent.on('task:execute', (payload: { executionId: string; debug?: { breakpoints: string[] } }, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    received.breakpoints = payload.debug?.breakpoints;
    void (async () => {
      await agent.emitWithAck('task:status', { executionId: payload.executionId, status: 'Running' });
      await agent.emitWithAck('task:debug:state', {
        executionId: payload.executionId,
        state: 'Paused',
        reason: 'breakpoint',
        commandId: payload.debug?.breakpoints[0],
        line: 3,
        commandType: 'log',
        variables: { total: 5, customer: { Name: 'Ayşe' } },
      });
    })();
  });
  agent.on('task:debug', (command: { executionId: string; action?: string }, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    received.actions.push(command);
    if (!command.action) return;
    void (async () => {
      await agent.emitWithAck('task:debug:state', { executionId: command.executionId, state: 'Running' });
      await agent.emitWithAck('task:complete', { executionId: command.executionId, status: 'Completed' });
    })();
  });
  await new Promise<void>((resolve, reject) => {
    agent.once('connect', () => resolve());
    agent.once('connect_error', (error: Error) => reject(error));
  });

  try {
    await page.goto(`/tasks/${task.id}`);
    await expect(page.getByText('Finally', { exact: true })).toBeVisible();

    // Breakpoint on the log inside the try.
    const block = page.locator('[data-row-id="c"]');
    await block.hover();
    await block.getByRole('button', { name: 'Add breakpoint', exact: true }).click();
    await expect(block.getByRole('button', { name: 'Remove breakpoint', exact: true })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Debug' }).click();
    await expect(page.getByText(`Debug ${name}`)).toBeVisible();
    await expect(page.getByText('The run stops before 1 breakpoint.')).toBeVisible();
    await page.getByRole('button', { name: 'Start debugging' }).click();

    // Stopped: the block is marked, the variables are shown.
    await expect(block.getByText('Stopped here')).toBeVisible();
    await expect(page.getByText('Stopped before line 3 · Log')).toBeVisible();
    await expect(page.getByText('total', { exact: true })).toBeVisible();
    await expect(page.getByText('record (1)')).toBeVisible();
    expect(received.breakpoints).toEqual(['c']);

    // F10 = step over; the fake agent then finishes the run.
    await page.keyboard.press('F10');
    await expect(page.getByText(`${name} completed`)).toBeVisible();
    await expect(page.getByText('DEBUG', { exact: true })).toHaveCount(0);
    await expect(block.getByText('Stopped here')).toHaveCount(0);
    expect(received.actions).toContainEqual(expect.objectContaining({ action: 'stepOver' }));
  } finally {
    agent.disconnect();
  }
});
