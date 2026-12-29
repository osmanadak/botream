import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_EVENTS, AGENT_NAMESPACE, type AuditLogDto, type Command, type ExecuteTaskPayload, type ExecutionDto, type PaginatedAuditLogs, type TaskDetailDto } from '@botream/shared';
import type { MailMessage } from '../../server/src/services/mail-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let admin: string;
const sockets: Socket[] = [];
const sentMail: MailMessage[] = [];

beforeAll(async () => {
  // The watch runs every 100 ms instead of every 30 s.
  app = await createTestApp({ runWatchMs: 100, mailTransport: async (_smtp, message) => void sentMail.push(message) });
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
  admin = (await login(app, 'admin')).body.accessToken;
  sentMail.length = 0;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(admin), ...(payload ? { payload } : {}) });
}

/** A fake agent that keeps every run going until it is told to stop, then reports Cancelled. */
function connectAgent(name: string): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'TEST-PC' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    void socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
  });
  socket.on(AGENT_EVENTS.cancel, ({ executionId }: { executionId: string }) => {
    void socket.emitWithAck(AGENT_EVENTS.complete, { executionId, status: 'Cancelled' });
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function createTask(name: string): Promise<TaskDetailDto> {
  const commands: Command[] = [{ id: 'a', type: 'log', params: { message: 'hello' } }];
  const task = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  return (await call('POST', `/api/tasks/${task.id}/versions`, { commands, baseVersionNumber: null })).json<TaskDetailDto>();
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const execution = (id: string) => call('GET', `/api/executions/${id}`).then((response) => response.json<ExecutionDto>());

async function startRunning(taskId: number): Promise<string> {
  const started = await call('POST', '/api/executions', { taskId });
  expect(started.statusCode).toBe(201);
  const id = started.json<ExecutionDto>().id;
  await waitFor(() => execution(id), (run) => run.status === 'Running', 'the run to start');
  return id;
}

/** Moves a running execution's start back, as if it had been running that long. */
const startedAgo = (id: string, ms: number) => app.prisma.execution.update({ where: { id: BigInt(id) }, data: { startedAt: new Date(Date.now() - ms) } });

describe('run time limits', () => {
  it('stops a run that goes past its task\'s maximum run time; it fails with the reason', async () => {
    const task = await createTask('Nightly import');
    const updated = await call('PUT', `/api/tasks/${task.id}`, { maxRunMinutes: 5 });
    expect(updated.json<TaskDetailDto>().maxRunMinutes).toBe(5);
    expect((await call('PUT', `/api/tasks/${task.id}`, { maxRunMinutes: 0 })).statusCode).toBe(400);
    await connectAgent('Robot-T');

    const id = await startRunning(task.id);
    // Within the limit: it keeps running.
    await startedAgo(id, 4 * 60_000);
    await sleep(300);
    expect((await execution(id)).status).toBe('Running');

    await startedAgo(id, 6 * 60_000);
    const stopped = await waitFor(() => execution(id), (run) => run.status !== 'Running', 'the run to be stopped');
    expect(stopped.status).toBe('Failed');
    expect(stopped.errorMessage).toBe("Stopped: the run went past the task's maximum run time of 5 minutes");
    const audit = (await call('GET', '/api/audit-logs?action=EXECUTION_TIMEOUT')).json<PaginatedAuditLogs>();
    expect(audit.items.map((entry: AuditLogDto) => entry.entityId)).toContain(id);

    // Without a limit nothing is stopped.
    await call('PUT', `/api/tasks/${task.id}`, { maxRunMinutes: null });
    const free = await startRunning(task.id);
    await startedAgo(free, 60 * 60_000);
    await sleep(300);
    expect((await execution(free)).status).toBe('Running');
  });

  it('emails once when a run takes far longer than its task usually does', async () => {
    await call('PUT', '/api/settings', { values: { 'smtp.host': 'smtp.test.local', 'smtp.from': 'robots@company.com', 'notifications.scheduleFailureEmails': 'ops@company.com' } });
    const task = await createTask('Invoice run');
    const agent = await connectAgent('Robot-L');
    // Its usual run: three completed runs of one minute.
    const agentId = (await app.prisma.agent.findFirstOrThrow({ where: { name: 'Robot-L' } })).id;
    const now = Date.now();
    await app.prisma.execution.createMany({
      data: [1, 2, 3].map((n) => ({ taskId: task.id, agentId, status: 'Completed', startedAt: new Date(now - n * 3_600_000), completedAt: new Date(now - n * 3_600_000 + 60_000), durationMs: 60_000 })),
    });

    const id = await startRunning(task.id);
    // Two minutes is not yet three times the usual minute.
    await startedAgo(id, 2 * 60_000 + 30_000);
    await sleep(300);
    expect(sentMail).toHaveLength(0);

    await startedAgo(id, 4 * 60_000);
    const [mail] = await waitFor(async () => sentMail, (sent) => sent.length > 0, 'the long-run email');
    expect(mail).toMatchObject({ to: ['ops@company.com'], subject: 'Run taking longer than usual: Invoice run' });
    expect(mail!.text).toContain('has been going for 4 minutes');
    expect(mail!.text).toContain('took 1 minute on average');
    // Once per run, and the run keeps going.
    await sleep(400);
    expect(sentMail).toHaveLength(1);
    expect((await execution(id)).status).toBe('Running');

    // 0 turns it off.
    agent.disconnect();
    await call('PUT', '/api/settings', { values: { 'notifications.longRunFactor': 0 } });
    await connectAgent('Robot-L');
    const second = await startRunning(task.id);
    await startedAgo(second, 30 * 60_000);
    await sleep(400);
    expect(sentMail).toHaveLength(1);
  });
});

describe('queue deadlines', () => {
  it('emails the work items that went past their deadline, each once', async () => {
    await call('PUT', '/api/settings', { values: { 'smtp.host': 'smtp.test.local', 'smtp.from': 'robots@company.com' } });
    const queue = (await call('POST', '/api/queues', { name: 'Claims' })).json<{ id: number }>();
    const past = new Date(Date.now() - 60_000).toISOString();
    await call('POST', `/api/queues/${queue.id}/items`, [
      { data: 1, reference: 'C-1', dueAt: past },
      { data: 2, reference: 'C-2', dueAt: new Date(Date.now() + 3_600_000).toISOString() },
    ]);
    // No recipients: nothing is sent and nothing is marked as reported.
    await sleep(300);
    expect(sentMail).toHaveLength(0);

    await call('PUT', '/api/settings', { values: { 'notifications.queueOverdueEmails': 'ops@company.com' } });
    const [mail] = await waitFor(async () => sentMail, (sent) => sent.length > 0, 'the overdue email');
    expect(mail).toMatchObject({ to: ['ops@company.com'], subject: '1 work item past the deadline: Claims' });
    expect(mail!.text).toContain('[Claims] C-1 (waiting)');
    expect(mail!.text).not.toContain('C-2');
    await sleep(400);
    expect(sentMail).toHaveLength(1);
  });
});
