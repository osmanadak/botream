import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, HUMAN_TASK_EVENTS, type HumanTaskDto, type PaginatedAuditLogs, type TaskDetailDto } from '@botream/shared';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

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
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

async function tokenOf(username: string): Promise<string> {
  return (await login(app, username)).body.accessToken;
}

function call(token: string, method: 'GET' | 'POST', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

/** A connected agent with a running execution of "Invoice check". */
async function runningExecution(): Promise<{ socket: Socket; executionId: string }> {
  const admin = await tokenOf('admin');
  const task = (await call(admin, 'POST', '/api/tasks', { name: 'Invoice check' })).json<TaskDetailDto>();
  await call(admin, 'POST', `/api/tasks/${task.id}/versions`, { baseVersionNumber: null, commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }] });
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-human-tasks'.padEnd(24, '0'), name: 'Robot-H' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('connect_error', reject);
  });
  const agent = await app.prisma.agent.findUniqueOrThrow({ where: { name: 'Robot-H' } });
  const user = await app.prisma.user.findUniqueOrThrow({ where: { username: 'admin' } });
  const execution = await app.prisma.execution.create({ data: { taskId: task.id, agentId: agent.id, status: 'Running', triggeredById: user.id, startedAt: new Date() } });
  return { socket, executionId: execution.id.toString() };
}

interface AgentReply {
  ok: boolean;
  reason?: string;
  task?: HumanTaskDto & { result: Record<string, unknown> | null };
}

function request(socket: Socket, payload: object): Promise<AgentReply> {
  return socket.timeout(5000).emitWithAck(HUMAN_TASK_EVENTS.request, payload) as Promise<AgentReply>;
}

describe('human tasks', () => {
  it('puts a form in the Inbox of the people it names, takes one completion and gives the agent the result', async () => {
    const { socket, executionId } = await runningExecution();
    const pdf = Buffer.from('%PDF-1.4 fake invoice');
    const created = await request(socket, {
      action: 'create',
      executionId,
      title: 'Check invoice F-1',
      description: 'Compare with the PDF',
      fields: 'InvoiceNo, Total:number, Date:date, Status:choice(Open|Closed), Approved:boolean',
      required: 'Total',
      readonly: 'InvoiceNo',
      values: { invoiceno: 'F-1', Total: 120.5, Date: '2026-10-05T00:00:00', Extra: 'ignored' },
      outcomes: ['Approve', 'Reject'],
      assignees: ['User', 'developer'],
      attachment: { name: 'invoice.pdf', contentType: 'application/pdf', data: pdf.toString('base64') },
      cancelWithRun: true,
    });
    expect(created.ok).toBe(true);
    const id = created.task!.id;
    expect(created.task).toMatchObject({ status: 'Open', taskName: 'Invoice check', values: { InvoiceNo: 'F-1', Total: 120.5, Date: '2026-10-05', Status: null, Approved: false }, result: null });

    // The User role and the developer see it; a Runner does not (it looks like it does not exist); Admins see everything.
    const user = await tokenOf('user');
    const runner = await tokenOf('runner');
    const admin = await tokenOf('admin');
    expect((await call(user, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>().map((task) => [task.title, task.canComplete])).toEqual([['Check invoice F-1', true]]);
    expect((await call(runner, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>()).toEqual([]);
    expect((await call(runner, 'GET', `/api/human-tasks/${id}`)).statusCode).toBe(404);
    expect((await call(admin, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>()).toHaveLength(1);

    const file = await call(user, 'GET', `/api/human-tasks/${id}/attachment`);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect(file.rawPayload.equals(pdf)).toBe(true);

    // Checked like the form: required fields, types, known buttons.
    expect((await call(user, 'POST', `/api/human-tasks/${id}/complete`, { outcome: 'Approve', values: { Total: '' } })).json().message).toBe('Total is required');
    expect((await call(user, 'POST', `/api/human-tasks/${id}/complete`, { outcome: 'Maybe', values: { Total: 1 } })).json().message).toBe('Choose one of: Approve, Reject');
    const done = await call(user, 'POST', `/api/human-tasks/${id}/complete`, { outcome: 'Approve', values: { InvoiceNo: 'changed', Total: 121, Date: '2026-10-06', Status: 'Closed', Approved: true } });
    expect(done.statusCode).toBe(200);
    expect(done.json<HumanTaskDto>()).toMatchObject({ status: 'Completed', outcome: 'Approve', completedBy: 'user', canComplete: false });
    // Only once.
    expect((await call(admin, 'POST', `/api/human-tasks/${id}/complete`, { outcome: 'Reject', values: { Total: 1 } })).statusCode).toBe(409);

    const read = await request(socket, { action: 'get', executionId, id });
    expect(read.task).toMatchObject({ status: 'Completed', outcome: 'Approve', completedBy: 'user', result: { InvoiceNo: 'F-1', Total: 121, Date: '2026-10-06', Status: 'Closed', Approved: true } });
    expect((await call(user, 'GET', '/api/human-tasks?view=done')).json<HumanTaskDto[]>().map((task) => task.outcome)).toEqual(['Approve']);

    const audit = (await call(admin, 'GET', '/api/audit-logs?action=HUMAN_TASK_COMPLETE')).json<PaginatedAuditLogs>();
    expect(audit.items[0]).toMatchObject({ entityId: String(id), details: { outcome: 'Approve', fields: ['InvoiceNo', 'Total', 'Date', 'Status', 'Approved'] } });
    expect(JSON.stringify(audit.items[0]!.details)).not.toContain('121');
  });

  it('refuses bad forms and other runs, cancels, expires, and closes asked tasks when the run ends', async () => {
    const { socket, executionId } = await runningExecution();
    expect(await request(socket, { action: 'create', executionId, title: 'Bad', fields: 'Total:money' })).toMatchObject({ ok: false, reason: expect.stringContaining('Unknown field type') });
    expect(await request(socket, { action: 'create', executionId: '999999', title: 'x', fields: 'Note' })).toMatchObject({ ok: false, reason: 'The execution is not running on this agent' });

    const later = (await request(socket, { action: 'create', executionId, title: 'Later', fields: 'Note' })).task!;
    const cancelled = await request(socket, { action: 'cancel', executionId, id: later.id });
    expect(cancelled.task!.status).toBe('Cancelled');

    const short = (await request(socket, { action: 'create', executionId, title: 'Short', fields: 'Note', timeoutMinutes: 0.001 })).task!;
    await sleep(150);
    expect((await request(socket, { action: 'get', executionId, id: short.id })).task!.status).toBe('Expired');

    const asked = (await request(socket, { action: 'create', executionId, title: 'Asked', fields: 'Note', cancelWithRun: true })).task!;
    const kept = (await request(socket, { action: 'create', executionId, title: 'Kept', fields: 'Note' })).task!;
    await socket.timeout(5000).emitWithAck('task:complete', { executionId, status: 'Completed' });
    for (let attempt = 0; attempt < 40; attempt++) {
      if ((await app.prisma.humanTask.findUniqueOrThrow({ where: { id: asked.id } })).status !== 'Open') break;
      await sleep(50);
    }
    const statuses = await app.prisma.humanTask.findMany({ where: { id: { in: [asked.id, kept.id] } }, orderBy: { id: 'asc' }, select: { title: true, status: true } });
    expect(statuses).toEqual([
      { title: 'Asked', status: 'Cancelled' },
      { title: 'Kept', status: 'Open' },
    ]);
  });
});
