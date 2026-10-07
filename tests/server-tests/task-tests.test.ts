import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_EVENTS, AGENT_NAMESPACE, type Command, type ExecuteTaskPayload, type TaskDetailDto, type TaskTestDto } from '@task1/shared';
import { evaluate, meets } from '../../server/src/services/task-test-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  app = await createTestApp();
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
  token = (await login(app, 'developer')).body.accessToken;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

/** A robot that doubles --amount into the total output, and refuses negative amounts with a business error. */
async function connectDoubler(): Promise<ExecuteTaskPayload[]> {
  const received: ExecuteTaskPayload[] = [];
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-doubler'.padEnd(24, '0'), name: 'Doubler', capabilities: ['enclosed-variables'] },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    received.push(payload);
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
      const amount = Number(payload.inputs.amount);
      await socket.emitWithAck(
        AGENT_EVENTS.complete,
        amount < 0
          ? { executionId: payload.executionId, status: 'Failed', error: { message: 'A negative amount is refused', line: 3, commandType: 'throw', type: 'Business' } }
          : { executionId: payload.executionId, status: 'Completed', outputs: { total: amount * 2, label: `Total ${amount * 2}` } },
      );
    })().catch(() => undefined);
  });
  await new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(undefined));
    socket.once('connect_error', reject);
  });
  return received;
}

const TASK: Command[] = [
  { id: 'a', type: 'input', params: { name: 'amount', type: 'number' } },
  { id: 'b', type: 'output', params: { name: 'total', type: 'number' } },
  { id: 'c', type: 'set', params: { name: 'total', type: 'number', value: '0' } },
];

async function createPushedTask(): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', { name: 'Doubler' })).json<TaskDetailDto>();
  await call('PUT', `/api/tasks/${task.id}/draft`, { commands: TASK });
  expect((await call('POST', `/api/tasks/${task.id}/push`, {})).statusCode).toBe(200);
  return task;
}

async function settled(taskId: number, workspace: 'local' | 'public'): Promise<TaskTestDto[]> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const tests = (await call('GET', `/api/tasks/${taskId}/tests?workspace=${workspace}`)).json<TaskTestDto[]>();
    if (tests.every((test) => !test.isActive || (test.lastRun && !['Queued', 'Running'].includes(test.lastRun.status)))) return tests;
    await sleep(50);
  }
  throw new Error('The tests never finished');
}

describe('task tests', () => {
  it('runs each test with its inputs and checks the outcome and the outputs', async () => {
    const received = await connectDoubler();
    const task = await createPushedTask();
    const add = (payload: object) => call('POST', `/api/tasks/${task.id}/tests`, payload);
    expect((await add({ name: 'Doubles', inputs: { amount: 21 }, expect: { outputs: [{ output: 'total', operator: 'equals', value: '42' }, { output: 'label', operator: 'contains', value: 'total 42' }] } })).statusCode).toBe(201);
    await add({ name: 'Refuses negative amounts', inputs: { amount: -1 }, expect: { status: 'Failed', errorContains: 'negative', errorType: 'Business' } });
    await add({ name: 'Wrong on purpose', inputs: { amount: 2 }, expect: { outputs: [{ output: 'total', operator: 'greaterthan', value: '10' }, { output: 'missing', operator: 'isempty' }] } });
    await add({ name: 'Switched off', inputs: { amount: 1 }, expect: {}, isActive: false });

    const started = await call('POST', `/api/tasks/${task.id}/tests/run`, { workspace: 'public' });
    expect(started.statusCode).toBe(202);
    const tests = await settled(task.id, 'public');
    expect(tests.map((test) => [test.name, test.lastRun?.status ?? null])).toEqual([
      ['Doubles', 'Passed'],
      ['Refuses negative amounts', 'Passed'],
      ['Wrong on purpose', 'Failed'],
      ['Switched off', null],
    ]);
    expect(received.map((payload) => payload.inputs)).toEqual([{ amount: 21 }, { amount: -1 }, { amount: 2 }]);
    const wrong = tests[2]!.lastRun!;
    expect(wrong).toMatchObject({ current: true, versionNumber: 1, workspace: 'public', startedBy: 'developer', executionId: expect.stringMatching(/^\d+$/) });
    expect(wrong.checks).toEqual([
      { check: 'Run', expected: 'completes', actual: 'completed', passed: true },
      { check: 'Output total', expected: '> 10', actual: '4', passed: false },
      { check: 'Output missing', expected: 'is empty', actual: '(no such output)', passed: false },
    ]);

    // A second start while they run is refused; a run of one test is possible.
    expect((await call('POST', `/api/tasks/${task.id}/tests/run`, { workspace: 'public', testIds: [tests[0]!.id] })).statusCode).toBe(202);
    await settled(task.id, 'public');
    expect(await app.prisma.auditLog.count({ where: { action: { startsWith: 'TASK_TEST' } } })).toBe(6);
  });

  it('can require passing tests on the local copy, as it is, before pushing', async () => {
    await connectDoubler();
    const task = await createPushedTask();
    await call('PUT', `/api/tasks/${task.id}`, { requirePassingTests: true });
    await call('POST', `/api/tasks/${task.id}/tests`, { name: 'Doubles', inputs: { amount: 3 }, expect: { outputs: [{ output: 'total', operator: 'equals', value: '6' }] } });

    expect((await call('POST', `/api/tasks/${task.id}/pull`, {})).statusCode).toBe(200);
    const changed = [...TASK, { id: 'd', type: 'log', params: { message: 'changed' } }] as Command[];
    await call('PUT', `/api/tasks/${task.id}/draft`, { commands: changed });
    const refused = await call('POST', `/api/tasks/${task.id}/push`, { keepPulled: true });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ message: string }>().message).toContain('not passed: Doubles');

    await call('POST', `/api/tasks/${task.id}/tests/run`, { workspace: 'local' });
    expect((await settled(task.id, 'local'))[0]!.lastRun).toMatchObject({ status: 'Passed', current: true, workspace: 'local' });
    expect((await call('POST', `/api/tasks/${task.id}/push`, { keepPulled: true })).statusCode).toBe(200);

    // Changed again after the tests: they no longer count.
    await call('PUT', `/api/tasks/${task.id}/draft`, { commands: [...changed, { id: 'e', type: 'log', params: { message: 'again' } }] });
    expect((await call('GET', `/api/tasks/${task.id}/tests?workspace=local`)).json<TaskTestDto[]>()[0]!.lastRun!.current).toBe(false);
    expect((await call('POST', `/api/tasks/${task.id}/push`, {})).statusCode).toBe(400);
  });

  it('is for the roles that build tasks', async () => {
    const task = await createPushedTask();
    token = (await login(app, 'runner')).body.accessToken;
    expect((await call('GET', `/api/tasks/${task.id}/tests`)).statusCode).toBe(403);
  });
});

describe('test checks', () => {
  it('compares numbers as numbers and text without case where it helps', () => {
    expect(meets(42, { output: 'x', operator: 'equals', value: '42.0' })).toBe(true);
    expect(meets('Ali', { output: 'x', operator: 'equals', value: 'ali' })).toBe(false);
    expect(meets('Order SAVED', { output: 'x', operator: 'contains', value: 'saved' })).toBe(true);
    expect(meets([], { output: 'x', operator: 'isempty', value: '' })).toBe(true);
    expect(meets({ a: 1 }, { output: 'x', operator: 'isnotempty', value: '' })).toBe(true);
    expect(meets('INV-2026-17', { output: 'x', operator: 'matches', value: '^INV-\\d{4}-\\d+$' })).toBe(true);
    expect(meets('x', { output: 'x', operator: 'matches', value: '(' })).toBe(false);
    expect(meets('abc', { output: 'x', operator: 'lessthan', value: '3' })).toBe(false);
  });

  it('expects a failure when told to', () => {
    const checks = evaluate({ status: 'Failed', errorContains: 'refused', outputs: [], timeoutSeconds: 60 }, { status: 'Completed', errorMessage: null, outputs: {} }, null);
    expect(checks.map((check) => check.passed)).toEqual([false, false]);
  });
});
