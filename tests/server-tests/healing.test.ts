import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  HEALING_EVENTS,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type ExecutionFailureDto,
  type FailureAnalysis,
  type HealingSuggestion,
  type TaskDetailDto,
} from '@task1/shared';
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
function connectAgent(name: string, heal = true): Promise<Socket> {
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

async function createTask(): Promise<TaskDetailDto> {
  const created = (await call('POST', '/api/tasks', { name: 'Save order' })).json<TaskDetailDto>();
  expect((await call('POST', `/api/tasks/${created.id}/versions`, { commands: [CAPTURE], baseVersionNumber: null })).statusCode).toBe(201);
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
    expect(payloads[0]!.healing).toEqual({ enabled: true, threshold: 90 });

    expect((await call('PUT', '/api/settings', { values: { 'healing.threshold': 85, 'healing.enabled': false } })).statusCode).toBe(200);
    expect((await call('PUT', '/api/settings', { values: { 'healing.threshold': 40 } })).statusCode).toBe(400);
    await runToEnd(task.id);
    expect(payloads[1]!.healing).toEqual({ enabled: false, threshold: 85 });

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
