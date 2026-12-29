import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  HEALING_EVENTS,
  ELEMENT_EVENTS,
  type CommandSelectorHealth,
  type ElementHealthEntry,
  type SelectorHealthReport,
  type SelectorHealthSummary,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type ExecutionFailureDto,
  type FailureAnalysis,
  type HealingSuggestion,
  type TaskDetailDto,
} from '@botream/shared';
import { redactVariables } from '../../server/src/services/failure-analysis-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

interface AiCall {
  body: { model: string; messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[] };
}

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];
const aiCalls: AiCall[] = [];
let aiAnswers: (() => Response)[] = [];
const payloads: ExecuteTaskPayload[] = [];

const CAPTURE = {
  id: 'cmd-save',
  type: 'capture',
  params: {
    action: 'click',
    dompath: '//button[@id="btnSave"]',
    properties: '{"match":{"tag":"button","id":"btnSave"},"other":{"text":"Save"}}',
  },
};

beforeAll(async () => {
  app = await createTestApp({
    aiFetch: async (_url, init) => {
      aiCalls.push({ body: JSON.parse(String(init.body)) as AiCall['body'] });
      const next = aiAnswers.shift();
      if (!next) throw new Error('No fake answer left');
      return next();
    },
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (typeof address !== 'object' || address === null) throw new Error('Server is not listening');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  token = (await login(app, 'admin')).body.accessToken;
  aiCalls.length = 0;
  aiAnswers = [];
  payloads.length = 0;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, authToken = token) {
  return app.inject({ method, url, headers: bearer(authToken), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

/** A fake agent that heals the capture command, then fails the run with the given variables. */
function connectAgent(name: string, heal = true, run: { elements?: ElementHealthEntry[]; status?: 'Completed' | 'Failed' } = {}): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'ROBOT-PC-1', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    payloads.push(payload);
    ack({ accepted: true });
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
      await socket.emitWithAck(AGENT_EVENTS.log, {
        executionId: payload.executionId,
        entries: [{ timestamp: new Date().toISOString(), level: 'Warning', message: "Not found: web element '//button[@id=\"btnSave\"]'. Self-healed", line: 1, commandType: 'capture' }],
      });
      if (heal) {
        await socket.emitWithAck(HEALING_EVENTS.report, {
          executionId: payload.executionId,
          entries: [
            {
              commandId: 'cmd-save',
              line: 1,
              kind: 'web',
              original: '//button[@id="btnSave"]',
              healed: '/html/body/button[2]',
              score: 0.93,
              properties: { tag: 'button', id: 'btnSaveOrder', text: 'Save' },
            },
          ],
        });
      }
      if (run.elements) await socket.emitWithAck(ELEMENT_EVENTS.report, { executionId: payload.executionId, entries: run.elements });
      if (run.status === 'Completed') {
        await socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Completed' });
        return;
      }
      await socket.emitWithAck(AGENT_EVENTS.complete, {
        executionId: payload.executionId,
        status: 'Failed',
        error: { message: 'Element not found: #total', line: 1, commandType: 'capture', type: 'System', variables: { orderNo: 'A-17', dbPassword: 'hunter2', login: { User: 'bot', Token: 'abc' } } },
      });
    })().catch(() => undefined);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function createTask(name = 'Save order', commands: object[] = [CAPTURE]): Promise<TaskDetailDto> {
  const created = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  expect((await call('POST', `/api/tasks/${created.id}/versions`, { commands, baseVersionNumber: null })).statusCode).toBe(201);
  return created;
}

async function runToEnd(taskId: number): Promise<ExecutionDto> {
  const started = await call('POST', '/api/executions', { taskId });
  expect(started.statusCode).toBe(201);
  const id = started.json<ExecutionDto>().id;
  for (let attempt = 0; attempt < 100; attempt++) {
    const execution = (await call('GET', `/api/executions/${id}`)).json<ExecutionDto>();
    if (execution.status !== 'Pending' && execution.status !== 'Running') return execution;
    await sleep(50);
  }
  throw new Error('The execution never finished');
}

describe('self-healing', () => {
  it('sends the settings to the agent, records healings and suggests them until applied or dismissed', async () => {
    await connectAgent('Robot-H');
    const task = await createTask();
    await runToEnd(task.id);
    expect(payloads[0]!.healing).toEqual({ enabled: true, threshold: 90, mode: 'auto', protectRiskyClicks: true });

    expect((await call('PUT', '/api/settings', { values: { 'healing.threshold': 85, 'healing.enabled': false } })).statusCode).toBe(200);
    expect((await call('PUT', '/api/settings', { values: { 'healing.threshold': 40 } })).statusCode).toBe(400);
    await runToEnd(task.id);
    expect(payloads[1]!.healing).toEqual({ enabled: false, threshold: 85, mode: 'off', protectRiskyClicks: true });

    const developer = (await login(app, 'developer')).body.accessToken;
    const lookup = await call('POST', '/api/healings/lookup', { commandIds: ['cmd-save', 'unknown'] }, developer);
    expect(lookup.statusCode).toBe(200);
    const [suggestion] = lookup.json<HealingSuggestion[]>();
    expect(lookup.json<HealingSuggestion[]>()).toHaveLength(1);
    expect(suggestion).toMatchObject({ commandId: 'cmd-save', kind: 'web', count: 2, score: 0.93, healed: '/html/body/button[2]', properties: { id: 'btnSaveOrder' } });

    const runner = (await login(app, 'runner')).body.accessToken;
    expect((await call('POST', '/api/healings/lookup', { commandIds: ['cmd-save'] }, runner)).statusCode).toBe(403);

    expect((await call('DELETE', '/api/healings/cmd-save?applied=true', undefined, developer)).statusCode).toBe(204);
    expect((await call('POST', '/api/healings/lookup', { commandIds: ['cmd-save'] }, developer)).json()).toEqual([]);
    const audit = (await call('GET', '/api/audit-logs?action=HEALING_APPLY')).json<{ items: { entityId: string; details: unknown }[] }>();
    expect(audit.items[0]).toMatchObject({ entityId: 'cmd-save' });
  });

  it('ignores healings reported for runs of another agent', async () => {
    await connectAgent('Robot-H', false);
    const task = await createTask();
    const run = await runToEnd(task.id);
    const other = await connectAgent('Robot-X', false);
    await other.emitWithAck(HEALING_EVENTS.report, {
      executionId: run.id,
      entries: [{ commandId: 'cmd-save', kind: 'web', original: 'a', healed: 'b', score: 0.95, properties: {} }],
    });
    expect((await call('POST', '/api/healings/lookup', { commandIds: ['cmd-save'] })).json()).toEqual([]);
  });
});

describe('AI failure analysis', () => {
  it('explains a failed run from its details, without secrets, and keeps the answer', async () => {
    await call('PUT', '/api/settings', { values: { 'ai.apiKey': 'nvapi-test-key-1234567890', 'ai.baseUrl': 'https://ai.example.com/v1', 'ai.model': 'test-model' } });
    await connectAgent('Robot-H');
    const task = await createTask();
    const run = await runToEnd(task.id);
    expect(run.status).toBe('Failed');

    aiAnswers.push(() => Response.json({ choices: [{ message: { content: '  What happened: the total was missing.\nLikely cause: slow page.\nHow to fix:\n- wait --type:element  ' } }] }));
    const response = await call('POST', `/api/executions/${run.id}/failure/analysis`, { language: 'tr-TR' });
    expect(response.statusCode).toBe(200);
    const analysis = response.json<FailureAnalysis>();
    expect(analysis).toMatchObject({ analysis: 'What happened: the total was missing.\nLikely cause: slow page.\nHow to fix:\n- wait --type:element', model: 'test-model' });

    const prompt = aiCalls[0]!.body.messages[1]!.content as string;
    expect(prompt).toContain('Element not found: #total');
    expect(prompt).toContain('capture --action:click');
    expect(prompt).toContain('Self-healed');
    expect(prompt).toContain('/html/body/button[2] (93% similar)');
    expect(prompt).toContain('A-17');
    expect(prompt).not.toContain('hunter2');
    expect(prompt).not.toContain('abc');
    expect(prompt).toContain('Write the answer in Turkish.');

    // Kept with the failure details.
    expect((await call('GET', `/api/executions/${run.id}/failure`)).json<ExecutionFailureDto>().analysis).toEqual(analysis);
    const audit = (await call('GET', '/api/audit-logs?action=AI_ANALYZE_FAILURE')).json<{ items: { entityId: string }[] }>();
    expect(audit.items[0]).toMatchObject({ entityId: run.id });
  });

  it('refuses runs that did not fail and explains when AI is not set up', async () => {
    await connectAgent('Robot-H');
    const task = await createTask();
    const run = await runToEnd(task.id);
    const notSetUp = await call('POST', `/api/executions/${run.id}/failure/analysis`, {});
    expect(notSetUp.statusCode).toBe(409);
    expect(notSetUp.json().message).toContain('Failure analysis is not set up');
    expect((await call('POST', '/api/executions/999999/failure/analysis', {})).statusCode).toBe(404);
  });

  it('leaves out secret-looking variables', () => {
    expect(JSON.parse(redactVariables('{"user":"bot","Password":"x","rows":[{"apiKey":"k","n":1}]}'))).toEqual({ user: 'bot', Password: '***', rows: [{ apiKey: '***', n: 1 }] });
    expect(redactVariables('not json')).toBe('{}');
  });
});

describe('self-healing policy per task', () => {
  it('sends the task policy, and called tasks their own', async () => {
    await connectAgent('Robot-H', false);
    const helper = await createTask('Helper', [{ id: 'h1', type: 'log', params: { message: 'hi' } }]);
    const main = await createTask('Main', [CAPTURE, { id: 'call', type: 'runtask', params: { name: 'Helper' } }]);
    expect(main.healingPolicy).toBeNull();

    const developer = (await login(app, 'developer')).body.accessToken;
    const updated = await call('PUT', `/api/tasks/${main.id}`, { healingPolicy: 'suggest' }, developer);
    expect(updated.json<TaskDetailDto>().healingPolicy).toBe('suggest');
    await call('PUT', `/api/tasks/${helper.id}`, { healingPolicy: 'off' }, developer);
    expect((await call('PUT', `/api/tasks/${main.id}`, { healingPolicy: 'sometimes' }, developer)).statusCode).toBe(400);
    await call('PUT', '/api/settings', { values: { 'healing.protectRiskyClicks': false } });

    await runToEnd(main.id);
    // Suggest only: agents that predate policies get enabled: false, so they never heal.
    expect(payloads[0]!.healing).toEqual({ enabled: false, threshold: 90, mode: 'suggest', protectRiskyClicks: false });
    expect(payloads[0]!.tasks).toMatchObject([{ name: 'Helper', healingMode: 'off' }]);

    // Back to the setting.
    await call('PUT', `/api/tasks/${main.id}`, { healingPolicy: null }, developer);
    await runToEnd(main.id);
    expect(payloads[1]!.healing).toMatchObject({ enabled: true, mode: 'auto' });
  });

  it('keeps whether a healed element was used', async () => {
    await connectAgent('Robot-H', false);
    const task = await createTask();
    const run = await runToEnd(task.id);
    const socket = sockets[0]!;
    await socket.emitWithAck(HEALING_EVENTS.report, {
      executionId: run.id,
      entries: [{ commandId: 'cmd-save', kind: 'web', original: 'a', healed: 'b', score: 0.95, properties: {}, used: false }],
    });
    expect((await call('POST', '/api/healings/lookup', { commandIds: ['cmd-save'] })).json<HealingSuggestion[]>()[0]).toMatchObject({ used: false });
  });
});

describe('selector health', () => {
  const element = (commandId: string, outcome: ElementHealthEntry['outcome'], score: number | null): ElementHealthEntry => ({ commandId, line: 1, kind: 'web', outcome, score, uses: 1 });

  it('reports every selector by its latest run, worst first, with the task and command', async () => {
    const commands = [
      CAPTURE,
      { id: 'cmd-total', type: 'capture', params: { action: 'gettext', dompath: '#total', output: 'total', properties: '{"match":{"tag":"td"}}' } },
      { id: 'cmd-name', type: 'capture', params: { action: 'settext', dompath: '#name', value: 'x', properties: '{"match":{"tag":"input"}}' } },
    ];
    const task = await createTask('Orders', commands);
    // First run: everything fine. Second run: the save button was healed, the name field drifted.
    await connectAgent('Robot-H', false, { status: 'Completed', elements: [element('cmd-save', 'Found', 1), element('cmd-total', 'Found', null), element('cmd-name', 'Found', 1)] });
    await runToEnd(task.id);
    sockets.splice(0).forEach((socket) => socket.disconnect());
    await sleep(100);
    await connectAgent('Robot-H', false, { status: 'Completed', elements: [element('cmd-save', 'Healed', 0.93), element('cmd-name', 'Found', 0.8), element('cmd-total', 'Fallback', 1)] });
    await runToEnd(task.id);

    const report = (await call('GET', '/api/selector-health?days=7')).json<SelectorHealthReport>();
    expect(report.summary).toMatchObject({ checked: 3, statuses: { Healed: 1, Fallback: 1, Drifting: 1, Healthy: 0, Broken: 0 }, healedSteps: 1, fallbackSteps: 1, preventedFailures: 1 });
    expect(report.items.map((item) => [item.commandId, item.status, item.runs])).toEqual([
      ['cmd-save', 'Healed', 2],
      ['cmd-total', 'Fallback', 2],
      ['cmd-name', 'Drifting', 2],
    ]);
    expect(report.items[0]).toMatchObject({ taskId: task.id, taskName: 'Orders', workspace: 'public', line: 1, commandType: 'capture', lastScore: 0.93, minScore: 0.93 });
    expect(report.items[0]!.summary).toContain('btnSave');

    // The drift warning comes from the settings.
    await call('PUT', '/api/settings', { values: { 'healing.driftWarning': 75 } });
    const relaxed = (await call('GET', '/api/selector-health/summary?days=7')).json<SelectorHealthSummary>();
    expect(relaxed.statuses).toMatchObject({ Drifting: 0, Healthy: 1 });

    // Runners see the figures, not the report.
    const runner = (await login(app, 'runner')).body.accessToken;
    expect((await call('GET', '/api/selector-health/summary', undefined, runner)).statusCode).toBe(200);
    expect((await call('GET', '/api/selector-health', undefined, runner)).statusCode).toBe(403);
  });

  it('lists only what needs attention, with the runs of the viewer\'s own local copy in their local workspace', async () => {
    const task = await createTask('Orders', [CAPTURE, { id: 'cmd-ok', type: 'capture', params: { action: 'click', dompath: '#ok', properties: '{"match":{"tag":"a"}}' } }]);
    // The public version: one healthy, one drifting.
    await connectAgent('Robot-H', false, { status: 'Completed', elements: [element('cmd-save', 'Found', 0.8), element('cmd-ok', 'Found', 1)] });
    await runToEnd(task.id);
    sockets.splice(0).forEach((socket) => socket.disconnect());
    await sleep(100);
    // The admin's local copy: the save button is not found there.
    expect((await call('POST', `/api/tasks/${task.id}/pull`, {})).statusCode).toBe(200);
    await connectAgent('Robot-H', false, { status: 'Completed', elements: [element('cmd-save', 'Failed', null)] });
    const started = await call('POST', '/api/executions', { taskId: task.id, workspace: 'local' });
    expect(started.statusCode).toBe(201);
    for (let attempt = 0; attempt < 100 && (await call('GET', `/api/executions/${started.json<ExecutionDto>().id}`)).json<ExecutionDto>().status !== 'Completed'; attempt++) await sleep(50);

    const mine = (await call('GET', '/api/selector-health?days=7')).json<SelectorHealthReport>();
    // The healthy command is counted, not listed; the local and the public save button are two entries.
    expect(mine.summary).toMatchObject({ checked: 3, statuses: { Broken: 1, Drifting: 1, Healthy: 1 } });
    expect(mine.items.map((item) => [item.commandId, item.status, item.workspace, item.taskId])).toEqual([
      ['cmd-save', 'Broken', 'local', task.id],
      ['cmd-save', 'Drifting', 'public', task.id],
    ]);

    // Another author sees the public runs only.
    const developer = (await login(app, 'developer')).body.accessToken;
    const theirs = (await call('GET', '/api/selector-health?days=7', undefined, developer)).json<SelectorHealthReport>();
    expect(theirs.summary).toMatchObject({ checked: 2, statuses: { Broken: 0, Drifting: 1, Healthy: 1 } });
    expect(theirs.items.map((item) => [item.commandId, item.workspace])).toEqual([['cmd-save', 'public']]);

    // The editor's warnings: the local editor shows the local run, the public editor the public runs; healthy commands are left out.
    const lookup = (workspace: string, token?: string) =>
      call('POST', '/api/selector-health/lookup', { commandIds: ['cmd-save', 'cmd-ok', 'cmd-unknown'], workspace }, token).then((response) => response.json<CommandSelectorHealth[]>());
    expect((await lookup('local')).map((item) => [item.commandId, item.status, item.workspace])).toEqual([['cmd-save', 'Broken', 'local']]);
    expect(await lookup('public')).toMatchObject([{ commandId: 'cmd-save', status: 'Drifting', workspace: 'public', lastScore: 0.8, runs: 1 }]);
    // Another author's local editor: the admin's local runs are not theirs.
    expect((await lookup('local', developer)).map((item) => [item.commandId, item.status, item.workspace])).toEqual([['cmd-save', 'Drifting', 'public']]);
    expect((await call('POST', '/api/selector-health/lookup', { commandIds: [] })).json()).toEqual([]);
    const runner = (await login(app, 'runner')).body.accessToken;
    expect((await call('POST', '/api/selector-health/lookup', { commandIds: ['cmd-save'] }, runner)).statusCode).toBe(403);
  });

  it('emails the daily report in the configured hour, once, when something needs attention', async () => {
    const { SelectorHealthService } = await import('../../server/src/services/selector-health-service.js');
    const sent: { to: string[]; subject: string; text: string }[] = [];
    const values: Record<string, unknown> = { 'notifications.selectorHealthEmails': 'rpa@example.com', 'notifications.selectorHealthHour': 6, 'healing.driftWarning': 95 };
    const settings = { getMany: async (keys: string[]) => Object.fromEntries(keys.map((key) => [key, values[key]])) };
    const mail = { send: async (message: (typeof sent)[number]) => void sent.push(message) };
    const service = new SelectorHealthService(app.prisma, settings as never, mail as never, app.log);
    const at = (hour: number) => new Date(2026, 9, 6, hour, 5);

    // Nothing ran: no email.
    expect(await service.sendDailyReportIfDue(at(6))).toBe(false);

    const task = await createTask();
    await connectAgent('Robot-H', false, { elements: [element('cmd-save', 'Failed', 0.5)] });
    await runToEnd(task.id);
    const fresh = new SelectorHealthService(app.prisma, settings as never, mail as never, app.log);
    expect(await fresh.sendDailyReportIfDue(at(5))).toBe(false);
    expect(await fresh.sendDailyReportIfDue(at(6))).toBe(true);
    expect(await fresh.sendDailyReportIfDue(at(6))).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: ['rpa@example.com'], subject: 'Selector health: 1 broken' });
    expect(sent[0]!.text).toContain('[Broken] Save order, line 1');
  });
});
