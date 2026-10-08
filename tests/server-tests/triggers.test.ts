import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  TRIGGER_EVENTS,
  type AgentDto,
  type AgentTrigger,
  type Command,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type TaskDetailDto,
  type TriggerDto,
  type TriggerWithToken,
  type VaultDto,
} from '@task1/shared';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  app = await createTestApp({ triggerRetryMs: 100 });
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
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

interface FakeAgent {
  socket: Socket;
  /** Every triggers:sync the agent got, newest last. */
  syncs: AgentTrigger[][];
  executions: ExecuteTaskPayload[];
}

/** An agent that answers triggers:sync and records the tasks it gets (finishing them when `finish` says so). */
async function connectAgent(name: string, finish: (payload: ExecuteTaskPayload) => boolean = () => true): Promise<FakeAgent> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'TEST-PC', agentVersion: '1.0.0', capabilities: ['enclosed-variables'] },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  const agent: FakeAgent = { socket, syncs: [], executions: [] };
  socket.on(TRIGGER_EVENTS.sync, (payload: { triggers: AgentTrigger[] }, ack: (reply: unknown) => void) => {
    agent.syncs.push(payload.triggers);
    ack({ accepted: true });
  });
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    agent.executions.push(payload);
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
      if (finish(payload)) await socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Completed' });
    })().catch(() => undefined);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  return agent;
}

async function agentId(name: string): Promise<number> {
  const agents = (await call('GET', '/api/agents')).json<AgentDto[]>();
  return agents.find((agent) => agent.name === name)!.id;
}

async function createSavedTask(name: string, commands: Command[] = [{ id: 'a', type: 'log', params: { message: 'hello' } }]): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  const saved = await call('POST', `/api/tasks/${task.id}/versions`, { commands, baseVersionNumber: null });
  expect(saved.statusCode).toBe(201);
  return saved.json<TaskDetailDto>();
}

async function until<T>(read: () => Promise<T> | T, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await sleep(50);
  }
  throw new Error('The condition never became true');
}

async function createTrigger(payload: object): Promise<TriggerWithToken> {
  const response = await call('POST', '/api/triggers', payload);
  expect(response.statusCode, response.body).toBe(201);
  return response.json<TriggerWithToken>();
}

describe('event triggers', () => {
  it('checks what each type needs', async () => {
    const task = await createSavedTask('Import');
    const robot = await connectAgent('Robot-T');
    const id = await agentId('Robot-T');
    const problem = async (payload: object) => (await call('POST', '/api/triggers', { name: 'T', taskId: task.id, ...payload })).json<{ message: string }>().message;

    expect(await problem({ type: 'file', config: { folder: 'C:\\In' } })).toContain('Choose the agent that watches');
    expect(await problem({ type: 'file', agentId: id, config: {} })).toBe('Enter the folder to watch');
    expect(await problem({ type: 'hotkey', agentId: id, config: { keys: 'A' } })).toContain('Add Ctrl, Alt, Shift or Win');
    expect(await problem({ type: 'hotkey', agentId: id, config: { keys: 'Ctrl+Hyper+A' } })).toContain("Unknown modifier 'hyper'");
    expect(await problem({ type: 'mail', agentId: id, config: { server: 'imap.company.com', vault: 'Nope', credential: 'x' } })).toBe("Vault 'Nope' not found");
    const draft = (await call('POST', '/api/tasks', { name: 'Never pushed' })).json<TaskDetailDto>();
    expect((await call('POST', '/api/triggers', { name: 'T', type: 'webhook', taskId: draft.id })).json<{ message: string }>().message).toContain('Push the task first');

    const hotkey = await createTrigger({ name: 'Start import', type: 'hotkey', taskId: task.id, agentId: id, config: { keys: 'Ctrl+Shift+F9' } });
    expect(hotkey.webhookToken).toBeNull();
    expect(await problem({ type: 'hotkey', agentId: id, config: { keys: 'ctrl + shift + f9' } })).toBe("'Start import' already uses this key combination on the agent");
    // Editing a trigger does not clash with itself.
    expect((await call('PUT', `/api/triggers/${hotkey.trigger.id}`, { name: 'Renamed' })).statusCode).toBe(200);
    robot.socket.disconnect();
  });

  it('keeps each agent up to date with the triggers it watches', async () => {
    const task = await createSavedTask('Import');
    const robot = await connectAgent('Robot-W');
    const id = await agentId('Robot-W');
    expect(await until(() => robot.syncs, (syncs) => syncs.length === 1)).toEqual([[]]);

    const file = await createTrigger({ name: 'Invoices', type: 'file', taskId: task.id, agentId: id, config: { folder: 'C:\\In', filter: '*.pdf' } });
    const synced = await until(() => robot.syncs, (syncs) => syncs.length === 2);
    expect(synced[1]).toEqual([{ id: file.trigger.id, type: 'file', name: 'Invoices', config: { folder: 'C:\\In', filter: '*.pdf', subfolders: false, event: 'created' } }]);

    // Webhooks are not the agent's business; a trigger turned off is no longer watched.
    await createTrigger({ name: 'Hook', type: 'webhook', taskId: task.id, agentId: id });
    await call('PUT', `/api/triggers/${file.trigger.id}`, { isActive: false });
    expect((await until(() => robot.syncs, (syncs) => syncs.length >= 4)).at(-1)).toEqual([]);

    // Reconnecting gets the list again.
    await call('PUT', `/api/triggers/${file.trigger.id}`, { isActive: true });
    robot.socket.disconnect();
    const again = await connectAgent('Robot-W');
    expect((await until(() => again.syncs, (syncs) => syncs.length === 1))[0]!.map((trigger) => trigger.name)).toEqual(['Invoices']);
  });

  it('starts the task on the watching agent with the event as the trigger input, and queues events while it is busy', async () => {
    const task = await createSavedTask('Book invoice');
    let hold = true;
    const robot = await connectAgent('Robot-F', () => !hold);
    const id = await agentId('Robot-F');
    const { trigger } = await createTrigger({ name: 'Invoices', type: 'file', taskId: task.id, agentId: id, config: { folder: 'C:\\In' }, inputs: { mode: 'fast' } });

    const fire = (data: object) => robot.socket.emitWithAck(TRIGGER_EVENTS.fire, { triggerId: trigger.id, data }) as Promise<{ ok: boolean; status: string; executionId?: string }>;
    const first = await fire({ Path: 'C:\\In\\a.pdf', Name: 'a.pdf' });
    expect(first).toMatchObject({ ok: true, status: 'Started' });
    expect(robot.executions[0]?.inputs).toEqual({ mode: 'fast', trigger: { Path: 'C:\\In\\a.pdf', Name: 'a.pdf' } });
    const execution = await until(() => call('GET', `/api/executions/${first.executionId}`).then((response) => response.json<ExecutionDto>()), (dto) => dto.status === 'Running');
    expect(execution).toMatchObject({ triggerId: trigger.id, triggerName: 'Invoices', triggeredBy: 'admin' });

    // The agent is busy: the next files wait, in order.
    expect(await fire({ Name: 'b.pdf' })).toMatchObject({ ok: true, status: 'Queued' });
    expect(await fire({ Name: 'c.pdf' })).toMatchObject({ ok: true, status: 'Queued' });
    expect((await call('GET', `/api/triggers/${trigger.id}`)).json<TriggerDto>()).toMatchObject({ queued: 2, lastStatus: 'Queued' });

    hold = false;
    await robot.socket.emitWithAck(AGENT_EVENTS.complete, { executionId: first.executionId, status: 'Completed' });
    // The server's timer retries the waiting events (every 100 ms in this test).
    await until(() => robot.executions, (executions) => executions.length === 3);
    expect(robot.executions.map((payload) => (payload.inputs.trigger as { Name: string }).Name)).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    // The count is written once the run has reached the agent.
    const fired = await until(async () => (await call('GET', `/api/triggers/${trigger.id}`)).json<TriggerDto>(), (dto) => dto.fireCount === 3);
    expect(fired).toMatchObject({ queued: 0, fireCount: 3, lastStatus: 'Started' });

    // Only the watching agent may fire it.
    const other = await connectAgent('Robot-X');
    expect(await other.socket.emitWithAck(TRIGGER_EVENTS.fire, { triggerId: trigger.id, data: {} })).toEqual({ ok: false, reason: 'Trigger not found' });
  });

  it('runs a webhook trigger when an outside system calls it with the token', async () => {
    const task = await createSavedTask('From the shop');
    const robot = await connectAgent('Robot-H');
    const { trigger, webhookToken } = await createTrigger({ name: 'New order', type: 'webhook', taskId: task.id });
    expect(trigger.webhookPath).toBe(`/api/hooks/${trigger.id}`);
    expect(webhookToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);

    const hook = (headers: Record<string, string>, payload: string, url = trigger.webhookPath!) => app.inject({ method: 'POST', url, headers, payload });
    const called = await hook({ 'content-type': 'application/json', 'x-botream-token': webhookToken! }, JSON.stringify({ orderNo: 'A-17' }), `${trigger.webhookPath}?source=shop`);
    expect(called.statusCode).toBe(202);
    expect(called.json()).toMatchObject({ status: 'Started' });
    await until(() => robot.executions, (executions) => executions.length === 1);
    expect(robot.executions[0]!.inputs.trigger).toMatchObject({ Body: { orderNo: 'A-17' }, Query: { source: 'shop' }, ContentType: 'application/json' });

    // Text bodies arrive as text; the token may also be a query parameter.
    await until(() => call('GET', '/api/executions').then((response) => response.json<{ items: ExecutionDto[] }>().items), (items) => items.every((item) => item.status === 'Completed'));
    expect((await hook({ 'content-type': 'text/plain' }, 'hello', `${trigger.webhookPath}?token=${webhookToken!}`)).statusCode).toBe(202);
    await until(() => robot.executions, (executions) => executions.length === 2);
    expect(robot.executions[1]!.inputs.trigger).toMatchObject({ Body: 'hello', Query: {} });

    expect((await hook({ 'x-botream-token': 'wrong' }, '')).statusCode).toBe(404);
    expect((await hook({}, '')).statusCode).toBe(404);
    const renewed = (await call('POST', `/api/triggers/${trigger.id}/token`)).json<TriggerWithToken>();
    expect((await hook({ 'x-botream-token': webhookToken! }, '')).statusCode).toBe(404);
    await call('PUT', `/api/triggers/${trigger.id}`, { isActive: false });
    expect((await hook({ 'x-botream-token': renewed.webhookToken! }, '')).statusCode).toBe(409);

    const actions = (await app.prisma.auditLog.findMany({ where: { entityType: 'Trigger' }, orderBy: { id: 'asc' } })).map((entry) => entry.action);
    expect(actions).toEqual(['TRIGGER_CREATE', 'TRIGGER_TOKEN_RENEW', 'TRIGGER_UPDATE']);
  });

  it('gives the watching agent the mailbox credential of a mail trigger, with its creator’s vault access', async () => {
    const task = await createSavedTask('Read orders');
    const vault = (await call('POST', '/api/vaults', { name: 'Mail' })).json<VaultDto>();
    await call('POST', `/api/vaults/${vault.id}/credentials`, { name: 'Orders mailbox', username: 'orders@company.com', password: 'Mailbox-Secret-1' });
    const robot = await connectAgent('Robot-M');
    const id = await agentId('Robot-M');
    const { trigger } = await createTrigger({
      name: 'Order mails',
      type: 'mail',
      taskId: task.id,
      agentId: id,
      config: { server: 'imap.company.com', vault: 'Mail', credential: 'Orders mailbox', subjectContains: 'Order' },
    });
    expect(trigger.config).toMatchObject({ port: 993, security: 'ssl', folder: 'INBOX', intervalSeconds: 60 });
    expect(await robot.socket.emitWithAck(TRIGGER_EVENTS.credential, { triggerId: trigger.id })).toEqual({ ok: true, username: 'orders@company.com', password: 'Mailbox-Secret-1' });
    const other = await connectAgent('Robot-N');
    expect(await other.socket.emitWithAck(TRIGGER_EVENTS.credential, { triggerId: trigger.id })).toEqual({ ok: false, reason: 'Trigger not found' });

    await robot.socket.emitWithAck(TRIGGER_EVENTS.problem, { triggerId: trigger.id, message: 'The mailbox refused the sign-in' });
    expect((await call('GET', `/api/triggers/${trigger.id}`)).json<TriggerDto>()).toMatchObject({ lastStatus: 'Failed', lastMessage: 'The mailbox refused the sign-in' });
  });
});
