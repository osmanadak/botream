import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  AGENT_SECRET_CAPABILITY,
  AGENT_SECRET_EVENT,
  CAPTURE_EVENTS,
  HUMAN_TASK_EVENTS,
  type AdminAgentDto,
  type AgentDto,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type HumanTaskDto,
  type PaginatedAuditLogs,
  type TaskDetailDto,
} from '@botream/shared';
import { TEST_AGENT_TOKEN, TEST_PASSWORD, bearer, createTestApp, login, resetData, setUserRoles, sleep } from './setup/helpers.js';
import bcrypt from 'bcryptjs';

let app: FastifyInstance;
let baseUrl: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  app = await createTestApp({ scheduler: false });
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
  // A second person who edits tasks, besides 'developer'.
  await app.prisma.user.create({ data: { username: 'colleague', email: 'colleague@test.local', passwordHash: await bcrypt.hash(TEST_PASSWORD, 4) } });
  await setUserRoles(app, 'colleague', ['Developer']);
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

async function tokenOf(username: string): Promise<string> {
  return (await login(app, username)).body.accessToken;
}

function call(token: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

interface AgentOptions {
  unattended?: boolean;
  capabilities?: string[];
  agentSecret?: string;
  /** Leaves the registration token out (agents drop it once they have their own secret). */
  noToken?: boolean;
  /** Stores the secret the server issues (acknowledged as stored). */
  onSecret?: (secret: string) => void;
}

function connectAgent(name: string, options: AgentOptions = {}): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: {
      ...(options.noToken ? {} : { token: TEST_AGENT_TOKEN }),
      machineKey: `machine-key-of-${name}`.padEnd(24, '0'),
      name,
      ...(options.unattended !== undefined ? { unattended: options.unattended } : {}),
      ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      ...(options.agentSecret ? { agentSecret: options.agentSecret } : {}),
    },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_SECRET_EVENT, (payload: { secret: string }, ack: (reply: unknown) => void) => {
    options.onSecret?.(payload.secret);
    ack({ stored: options.onSecret !== undefined });
  });
  // Runs: accepted and reported running (they stay running).
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    void socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' }).catch(() => undefined);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function agentIdOf(name: string): Promise<number> {
  return (await app.prisma.agent.findUniqueOrThrow({ where: { name } })).id;
}

async function userIdOf(username: string): Promise<number> {
  return (await app.prisma.user.findUniqueOrThrow({ where: { username } })).id;
}

async function createSavedTask(token: string, name: string): Promise<TaskDetailDto> {
  const task = (await call(token, 'POST', '/api/tasks', { name })).json<TaskDetailDto>();
  const saved = await call(token, 'POST', `/api/tasks/${task.id}/versions`, { commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }], baseVersionNumber: null });
  expect(saved.statusCode).toBe(201);
  return saved.json<TaskDetailDto>();
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await sleep(30);
  }
  throw new Error('The condition never became true');
}

describe('workstation agents belong to a person', () => {
  it('runs tasks by hand on a workstation only for its owner and agent managers', async () => {
    const [admin, developer, colleague] = await Promise.all([tokenOf('admin'), tokenOf('developer'), tokenOf('colleague')]);
    const task = await createSavedTask(admin, 'Try out');
    await connectAgent('Desk-Dev', { unattended: false });
    const desk = await agentIdOf('Desk-Dev');
    const run = (token: string, agentId?: number) => call(token, 'POST', '/api/executions', { taskId: task.id, ...(agentId ? { agentId } : {}) });

    // Without an owner only agent managers use it.
    expect((await run(developer, desk)).json<{ message: string }>()).toMatchObject({ message: expect.stringContaining('without an owner') });
    expect((await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>()[0]).toMatchObject({ mode: 'workstation', owner: null, allowCapture: false });

    // The owner is set on the Agents page (agent managers only, audited).
    expect((await call(developer, 'PUT', `/api/admin/agents/${desk}/access`, { ownerUserId: await userIdOf('developer') })).statusCode).toBe(403);
    const owned = await call(admin, 'PUT', `/api/admin/agents/${desk}/access`, { ownerUserId: await userIdOf('developer') });
    expect(owned.json<AdminAgentDto>()).toMatchObject({ owner: { username: 'developer' } });
    const audit = (await call(admin, 'GET', '/api/audit-logs?action=AGENT_ACCESS_UPDATE')).json<PaginatedAuditLogs>();
    expect(audit.items[0]?.details).toMatchObject({ name: 'Desk-Dev', owner: { from: null, to: 'developer' } });

    // A colleague may not run on it, chosen or as "any agent"; the owner may.
    const refused = await run(colleague, desk);
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ message: string }>().message).toContain("another person's workstation agent");
    expect((await run(colleague)).statusCode).toBe(409);
    const mine = await run(developer);
    expect(mine.statusCode).toBe(201);
    expect(mine.json<ExecutionDto>().agentName).toBe('Desk-Dev');
  });

  it('captures on a workstation only for its owner, and on a robot only when it allows capture', async () => {
    const [admin, developer, colleague] = await Promise.all([tokenOf('admin'), tokenOf('developer'), tokenOf('colleague')]);
    for (const name of ['Desk-Dev', 'Robot-1']) {
      const socket = await connectAgent(name, { unattended: name.startsWith('Robot') });
      socket.on(CAPTURE_EVENTS.windowsList, (_payload: unknown, ack: (reply: unknown) => void) => ack({ windows: [] }));
    }
    const desk = await agentIdOf('Desk-Dev');
    const robot = await agentIdOf('Robot-1');
    await call(admin, 'PUT', `/api/admin/agents/${desk}/access`, { ownerUserId: await userIdOf('developer') });
    const windows = (token: string, agentId: number) => call(token, 'GET', `/api/captures/windows?agentId=${agentId}`);

    expect((await windows(developer, desk)).statusCode).toBe(200);
    expect((await windows(colleague, desk)).json<{ message: string }>()).toMatchObject({ message: expect.stringContaining("another person's workstation agent") });
    expect((await windows(colleague, robot)).json<{ message: string }>()).toMatchObject({ message: expect.stringContaining('is not allowed') });
    expect((await windows(admin, robot)).statusCode).toBe(200);
    await call(admin, 'PUT', `/api/admin/agents/${robot}/access`, { allowCapture: true });
    expect((await windows(colleague, robot)).statusCode).toBe(200);

    // Without a chosen agent: the one online agent the person may capture on.
    await call(admin, 'PUT', `/api/admin/agents/${robot}/access`, { allowCapture: false });
    expect((await call(developer, 'GET', '/api/captures/windows')).statusCode).toBe(200);
    expect((await call(colleague, 'GET', '/api/captures/windows')).json<{ message: string }>().message).toBe('No agent you may capture on is online');
  });
});

describe('agent identity', () => {
  it("issues an agent its own secret on first connection and refuses its machine key without it", async () => {
    const admin = await tokenOf('admin');
    let secret = '';
    await connectAgent('Robot-S', { capabilities: [AGENT_SECRET_CAPABILITY], onSecret: (value) => (secret = value) });
    const id = await agentIdOf('Robot-S');
    const stored = await waitFor(() => app.prisma.agent.findUniqueOrThrow({ where: { id } }), (agent) => agent.secretHash !== null);
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.secretHash).not.toContain(secret);
    expect((await call(admin, 'GET', '/api/agents')).json<AgentDto[]>()[0]).toMatchObject({ identity: 'secured' });
    for (const socket of sockets.splice(0)) socket.disconnect();

    // Someone with the token and the machine key, but not the secret.
    await expect(connectAgent('Robot-S', { capabilities: [AGENT_SECRET_CAPABILITY] })).rejects.toThrow(/identity does not match/);
    const audit = (await call(admin, 'GET', '/api/audit-logs?action=AGENT_CONNECT_REJECTED')).json<PaginatedAuditLogs>();
    expect(audit.items[0]?.details).toMatchObject({ reason: 'identity mismatch', name: 'Robot-S' });
    await connectAgent('Robot-S', { capabilities: [AGENT_SECRET_CAPABILITY], agentSecret: secret });

    // Reset identity (e.g. after reinstalling): the connection closes, the next one gets a new secret.
    const reset = await call(admin, 'POST', `/api/admin/agents/${id}/reset-identity`);
    expect(reset.json<AdminAgentDto>()).toMatchObject({ identity: 'legacy' });
    let renewed = '';
    await connectAgent('Robot-S', { capabilities: [AGENT_SECRET_CAPABILITY], onSecret: (value) => (renewed = value) });
    await waitFor(() => app.prisma.agent.findUniqueOrThrow({ where: { id } }), (agent) => agent.secretHash !== null);
    expect(renewed).not.toBe(secret);
    const actions = (await call(admin, 'GET', '/api/audit-logs?entityType=Agent')).json<PaginatedAuditLogs>().items.map((entry) => entry.action);
    expect(actions).toEqual(expect.arrayContaining(['AGENT_IDENTITY_ISSUED', 'AGENT_IDENTITY_RESET']));
  });

  it('lets an agent with its own secret connect without the registration token, and nobody else', async () => {
    const admin = await tokenOf('admin');
    // Without the token and without a secret: refused, as an unknown agent with a secret is.
    await expect(connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], noToken: true })).rejects.toThrow(/Invalid agent credentials/);
    await expect(connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], noToken: true, agentSecret: 'f'.repeat(64) })).rejects.toThrow(/Invalid agent credentials/);

    let secret = '';
    await connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], onSecret: (value) => (secret = value) });
    const id = await agentIdOf('Robot-T');
    await waitFor(() => app.prisma.agent.findUniqueOrThrow({ where: { id } }), (agent) => agent.secretHash !== null);
    for (const socket of sockets.splice(0)) socket.disconnect();

    // The agent dropped its token: the secret alone proves it; a wrong one does not.
    await connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], noToken: true, agentSecret: secret });
    for (const socket of sockets.splice(0)) socket.disconnect();
    await expect(connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], noToken: true, agentSecret: 'e'.repeat(64) })).rejects.toThrow(/identity does not match/);

    // After its identity was reset, the agent needs the token again to register anew.
    await call(admin, 'POST', `/api/admin/agents/${id}/reset-identity`);
    await expect(connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], noToken: true, agentSecret: secret })).rejects.toThrow(/Invalid agent credentials/);
    await connectAgent('Robot-T', { capabilities: [AGENT_SECRET_CAPABILITY], agentSecret: secret, onSecret: () => undefined });
    const reasons = (await call(admin, 'GET', '/api/audit-logs?action=AGENT_CONNECT_REJECTED')).json<PaginatedAuditLogs>().items.map((entry) => (entry.details as { reason?: string }).reason);
    expect(reasons).toEqual(expect.arrayContaining(['no token', 'identity mismatch']));
  });

  it('keeps no secret for agents that cannot store one, or that did not confirm it', async () => {
    const admin = await tokenOf('admin');
    await connectAgent('Robot-Old');
    // Announces the capability but does not acknowledge the secret: nothing is stored, it is not locked out.
    await connectAgent('Robot-Lost', { capabilities: [AGENT_SECRET_CAPABILITY] });
    await sleep(200);
    const agents = (await call(admin, 'GET', '/api/agents')).json<AgentDto[]>();
    expect(agents.map((agent) => [agent.name, agent.identity])).toEqual([
      ['Robot-Lost', 'pending'],
      ['Robot-Old', 'legacy'],
    ]);
    expect(await app.prisma.agent.count({ where: { secretHash: { not: null } } })).toBe(0);
  });
});

describe('what a run may reach', () => {
  it("lets stoptask reach only runs its starter may see, and only from a run that is running", async () => {
    // The Runner role runs tasks but sees only its own runs (no executions.viewAll).
    const [developer, colleague] = await Promise.all([tokenOf('developer'), tokenOf('runner')]);
    const target = await createSavedTask(developer, 'Target');
    const controller = await createSavedTask(developer, 'Controller');
    const robotA = await connectAgent('Robot-A');
    const cancelled: string[] = [];
    robotA.on(AGENT_EVENTS.cancel, (payload: { executionId: string }, ack: (reply: unknown) => void) => {
      cancelled.push(payload.executionId);
      ack({ accepted: true });
    });
    const run = (await call(developer, 'POST', '/api/executions', { taskId: target.id })).json<ExecutionDto>();
    const robotB = await connectAgent('Robot-B');
    const controlling = (await call(colleague, 'POST', '/api/executions', { taskId: controller.id })).json<ExecutionDto>();
    await waitFor(() => app.prisma.execution.findMany({ where: { status: 'Running' } }), (runs) => runs.length === 2);

    // The colleague may not see the developer's runs: their task's stoptask reaches none.
    const control = (executionId: string) => robotB.emitWithAck(AGENT_EVENTS.control, { executionId, action: 'stop', task: 'Target' }) as Promise<unknown>;
    expect(await control(controlling.id)).toEqual({ ok: true, count: 0 });
    // A run that is not running on this agent may not ask at all.
    expect(await control(run.id)).toMatchObject({ ok: false, reason: 'The calling execution is not running on this agent' });
    expect(cancelled).toEqual([]);
  });

  it("gives a run only its own task's or starter's human tasks, and keeps role names apart from user names", async () => {
    const admin = await tokenOf('admin');
    const first = await createSavedTask(admin, 'First');
    const second = await createSavedTask(admin, 'Second');
    const socket = await connectAgent('Robot-H');
    const agentId = await agentIdOf('Robot-H');
    const runOf = async (taskId: number, username: string) =>
      (await app.prisma.execution.create({ data: { taskId, agentId, status: 'Running', triggeredById: await userIdOf(username), startedAt: new Date() } })).id.toString();
    const request = (payload: object) => socket.timeout(5000).emitWithAck(HUMAN_TASK_EVENTS.request, payload) as Promise<{ ok: boolean; reason?: string; task?: HumanTaskDto }>;

    // A user named like a role.
    await app.prisma.user.create({ data: { username: 'Runner2', email: 'runner2@test.local', passwordHash: await bcrypt.hash(TEST_PASSWORD, 4) } });
    await app.prisma.role.create({ data: { name: 'Runner2', description: 'A role named like a user', permissionsJson: '[]' } });
    await setUserRoles(app, 'Runner2', ['User']);

    const mine = await runOf(first.id, 'admin');
    const created = await request({ action: 'create', executionId: mine, title: 'For the role', fields: 'Note', assignees: ['Runner2'] });
    const id = created.task!.id;
    // Another task's run started by someone else: the task looks missing.
    const other = await runOf(second.id, 'developer');
    expect(await request({ action: 'get', executionId: other, id })).toMatchObject({ ok: false, reason: `Human task ${id} not found` });
    expect(await request({ action: 'cancel', executionId: other, id })).toMatchObject({ ok: false });
    // A later run of the same task may pick it up.
    const later = await runOf(first.id, 'developer');
    expect(await request({ action: 'get', executionId: later, id })).toMatchObject({ ok: true, task: { status: 'Open' } });

    // "Runner2" is the role: the user called Runner2 does not hold it and does not see the task.
    const named = await tokenOf('Runner2');
    expect((await call(named, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>()).toEqual([]);
    const forUser = await request({ action: 'create', executionId: mine, title: 'For the user', fields: 'Note', assignees: ['user:Runner2'] });
    expect((await call(named, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>().map((task) => task.id)).toEqual([forUser.task!.id]);
  });
});
