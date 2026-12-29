import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  QUEUE_EVENTS,
  type AddWorkItemResult,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type PaginatedWorkItems,
  type TaskDetailDto,
  type WorkQueueDto,
} from '@botream/shared';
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

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
  return app.inject({ method, url, headers: bearer(token), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

type Reply = { ok: boolean; reason?: string } & Record<string, unknown>;

/** A fake agent that runs `work` for every task it gets, then reports Completed. */
function connectAgent(name: string, work: (ask: (payload: object) => Promise<Reply>, payload: ExecuteTaskPayload) => Promise<void>): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'TEST-PC', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
      const ask = (request: object) => socket.emitWithAck(QUEUE_EVENTS.request, { executionId: payload.executionId, ...request }) as Promise<Reply>;
      try {
        await work(ask, payload);
        await socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Completed' });
      } catch (error) {
        await socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Failed', error: { message: String(error) } });
      }
    })();
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function createQueue(name: string, maxRetries = 0): Promise<WorkQueueDto> {
  const response = await call('POST', '/api/queues', { name, maxRetries });
  expect(response.statusCode).toBe(201);
  return response.json<WorkQueueDto>();
}

async function runTask(name: string): Promise<ExecutionDto> {
  const created = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  await call('POST', `/api/tasks/${created.id}/versions`, { commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }], baseVersionNumber: null });
  const started = await call('POST', '/api/executions', { taskId: created.id });
  expect(started.statusCode).toBe(201);
  const id = started.json<ExecutionDto>().id;
  for (let attempt = 0; attempt < 100; attempt++) {
    const execution = (await call('GET', `/api/executions/${id}`)).json<ExecutionDto>();
    if (execution.status !== 'Pending' && execution.status !== 'Running') return execution;
    await sleep(50);
  }
  throw new Error('The execution never finished');
}

describe('work queues', () => {
  it('manages queues and items over the API', async () => {
    const queue = await createQueue('Invoices', 2);
    expect(queue).toMatchObject({ name: 'Invoices', maxRetries: 2, createdBy: 'developer', counts: { New: 0, InProgress: 0, Completed: 0, Failed: 0 } });
    expect((await call('POST', '/api/queues', { name: 'invoices' })).statusCode).toBe(409); // names are unique (case-insensitive)

    const added = await call('POST', `/api/queues/${queue.id}/items`, [
      { data: { no: 'A-1', total: 10 }, reference: 'A-1' },
      { data: { no: 'A-2' }, reference: 'A-2', priority: 5 },
      { data: { no: 'A-1 again' }, reference: 'A-1' },
      { data: 'plain' },
    ]);
    expect(added.statusCode).toBe(201);
    const results = added.json<AddWorkItemResult[]>();
    expect(results.map((result) => result.added)).toEqual([true, true, false, true]);
    expect(results[2]!.id).toBe(results[0]!.id);

    const listed = (await call('GET', `/api/queues/${queue.id}/items?status=New`)).json<PaginatedWorkItems>();
    expect(listed.total).toBe(3);
    expect(listed.items.map((item) => item.reference)).toEqual([null, 'A-2', 'A-1']);
    expect(listed.items[2]!.data).toEqual({ no: 'A-1', total: 10 });
    expect((await call('GET', `/api/queues/${queue.id}/items?search=A-2`)).json<PaginatedWorkItems>().total).toBe(1);
    expect((await call('GET', '/api/queues')).json<WorkQueueDto[]>()[0]!.counts.New).toBe(3);

    const updated = await call('PUT', `/api/queues/${queue.id}`, { description: 'Monthly invoices', maxRetries: 1 });
    expect(updated.json<WorkQueueDto>()).toMatchObject({ description: 'Monthly invoices', maxRetries: 1 });

    expect((await call('DELETE', `/api/queues/${queue.id}/items/${results[1]!.id}`)).statusCode).toBe(204);
    expect((await call('POST', `/api/queues/${queue.id}/items/${results[0]!.id}/retry`)).statusCode).toBe(409); // only failed items

    // Runners look but do not change.
    token = (await login(app, 'runner')).body.accessToken;
    expect((await call('GET', '/api/queues')).statusCode).toBe(200);
    expect((await call('POST', `/api/queues/${queue.id}/items`, { data: 1 })).statusCode).toBe(403);
    token = (await login(app, 'developer')).body.accessToken;
    expect((await call('DELETE', `/api/queues/${queue.id}`)).statusCode).toBe(204);
    expect((await call('GET', `/api/queues/${queue.id}`)).statusCode).toBe(404);
  });

  it('lets a running task add, take, complete and fail items with retries', async () => {
    const queue = await createQueue('Orders', 1);
    const seen: Reply[] = [];
    await connectAgent('Robot-Q', async (ask) => {
      seen.push(await ask({ action: 'add', queue: 'Orders', item: { data: { no: 'O-1' }, reference: 'O-1' } }));
      seen.push(await ask({ action: 'add', queue: 'Orders', item: { data: { no: 'O-2' }, reference: 'O-2', priority: 9 } }));
      seen.push(await ask({ action: 'add', queue: 'Orders', item: { data: { no: 'dup' }, reference: 'O-1' } }));
      seen.push(await ask({ action: 'count', queue: 'Orders', status: 'New' }));
      const first = await ask({ action: 'next', queue: 'Orders' });
      seen.push(first);
      seen.push(await ask({ action: 'complete', itemId: (first.item as { id: string }).id, result: { ok: true } }));
      const second = await ask({ action: 'next', queue: 'Orders' });
      seen.push(second);
      seen.push(await ask({ action: 'fail', itemId: (second.item as { id: string }).id, reason: 'bad' })); // retried (1 of 1)
      const again = await ask({ action: 'next', queue: 'Orders' });
      seen.push(again);
      seen.push(await ask({ action: 'fail', itemId: (again.item as { id: string }).id, reason: 'still bad' })); // out of retries
      seen.push(await ask({ action: 'next', queue: 'Orders' }));
      seen.push(await ask({ action: 'complete', itemId: (again.item as { id: string }).id }));
      seen.push(await ask({ action: 'next', queue: 'Missing' }));
    });

    const execution = await runTask('Process orders');
    expect(execution.status).toBe('Completed');
    expect(seen.map((reply) => reply.ok)).toEqual([true, true, true, true, true, true, true, true, true, true, true, false, false]);
    expect(seen[2]).toMatchObject({ added: false });
    expect(seen[3]).toMatchObject({ count: 2 });
    expect(seen[4]!.item).toMatchObject({ reference: 'O-2', status: 'InProgress', attempt: 1, executionId: execution.id }); // the higher priority first
    expect(seen[6]!.item).toMatchObject({ reference: 'O-1', attempt: 1 });
    expect(seen[7]).toMatchObject({ retried: true, attempt: 1, maxRetries: 1 });
    expect(seen[8]!.item).toMatchObject({ reference: 'O-1', attempt: 2 });
    expect(seen[9]).toMatchObject({ retried: false });
    expect(seen[10]!.item).toBeNull();
    expect(seen[11]!.reason).toContain('not being processed');
    expect(seen[12]!.reason).toContain("Queue 'Missing' not found");

    const items = (await call('GET', `/api/queues/${queue.id}/items`)).json<PaginatedWorkItems>().items;
    expect(items.map((item) => [item.reference, item.status, item.attempt, item.errorMessage])).toEqual([
      ['O-2', 'Completed', 1, null],
      ['O-1', 'Failed', 2, 'still bad'],
    ]);
    expect(items[0]!.result).toEqual({ ok: true });

    // A failed item can be put back by hand, and a finished run cannot touch the queue any more.
    const retried = await call('POST', `/api/queues/${queue.id}/items/${items[1]!.id}/retry`);
    expect(retried.json()).toMatchObject({ status: 'New', attempt: 0, errorMessage: null });
  });

  it('gives items a deadline, takes the earliest first and counts what was done in time', async () => {
    // The queue's SLA is the deadline of items added without their own.
    const sla = (await call('POST', '/api/queues', { name: 'Claims', slaMinutes: 60 })).json<WorkQueueDto>();
    expect(sla.slaMinutes).toBe(60);
    expect((await call('POST', '/api/queues', { name: 'Bad', slaMinutes: 0 })).statusCode).toBe(400);
    const before = Date.now();
    await call('POST', `/api/queues/${sla.id}/items`, [{ data: 1, reference: 'own', dueAt: '2030-01-01T09:00:00+03:00' }, { data: 2, reference: 'default' }]);
    const claims = (await call('GET', `/api/queues/${sla.id}/items`)).json<PaginatedWorkItems>().items;
    expect(claims.find((item) => item.reference === 'own')!.dueAt).toBe('2030-01-01T06:00:00.000Z');
    const defaultDue = new Date(claims.find((item) => item.reference === 'default')!.dueAt!).getTime();
    expect(defaultDue).toBeGreaterThanOrEqual(before + 60 * 60_000);
    expect(defaultDue).toBeLessThan(Date.now() + 60 * 60_000 + 1000);

    // Without an SLA: priority first, then the earliest deadline, items without one last.
    const queue = await createQueue('Orders');
    const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
    await call('POST', `/api/queues/${queue.id}/items`, [
      { data: 'x', reference: 'no deadline' },
      { data: 'y', reference: 'in 2 h', dueAt: inHours(2) },
      { data: 'z', reference: 'in 1 h', dueAt: inHours(1) },
      { data: 'w', reference: 'urgent', priority: 3 },
    ]);
    const taken: string[] = [];
    await connectAgent('Robot-D', async (ask) => {
      for (let round = 0; round < 4; round++) {
        const reply = await ask({ action: 'next', queue: 'Orders' });
        const item = reply.item as { id: string; reference: string; dueAt: string | null };
        taken.push(item.reference);
        await ask({ action: 'complete', itemId: item.id });
      }
      await ask({ action: 'add', queue: 'Orders', item: { data: 'from a task', reference: 'task', dueAt: inHours(-1) } });
    });
    expect((await runTask('Process orders')).status).toBe('Completed');
    expect(taken).toEqual(['urgent', 'in 1 h', 'in 2 h', 'no deadline']);

    // The item a task added is already past its deadline; the two completed ones with deadlines were in time.
    const orders = (await call('GET', `/api/queues/${queue.id}/items`)).json<PaginatedWorkItems>().items;
    expect(orders.map((item) => [item.reference, item.sla])).toEqual([
      ['task', 'overdue'],
      ['urgent', null],
      ['in 1 h', 'met'],
      ['in 2 h', 'met'],
      ['no deadline', null],
    ]);
    // One finished late.
    const late = orders.find((item) => item.reference === 'in 2 h')!;
    await app.prisma.workItem.update({ where: { id: BigInt(late.id) }, data: { dueAt: new Date(Date.now() - 60_000), completedAt: new Date() } });
    const listed = (await call('GET', '/api/queues')).json<WorkQueueDto[]>().find((entry) => entry.id === queue.id)!;
    expect(listed).toMatchObject({ overdue: 1, sla: { met: 1, missed: 1 } });
  });

  it('returns items a run left in progress to the queue when the run ends', async () => {
    const queue = await createQueue('Stuck', 0);
    await call('POST', `/api/queues/${queue.id}/items`, [{ data: 1, reference: 'x' }, { data: 2, reference: 'y' }]);
    await connectAgent('Robot-S', async (ask) => {
      await ask({ action: 'next', queue: 'Stuck' });
      await ask({ action: 'next', queue: 'Stuck' });
      throw new Error('crashed mid-way');
    });
    const execution = await runTask('Crashes');
    expect(execution.status).toBe('Failed');
    await sleep(100); // the release runs after the status change
    const items = (await call('GET', `/api/queues/${queue.id}/items`)).json<PaginatedWorkItems>().items;
    // maxRetries 0 and attempt 1: no retry left, so they fail with the reason.
    expect(items.map((item) => [item.status, item.errorMessage])).toEqual([
      ['Failed', 'The run ended before the item was completed'],
      ['Failed', 'The run ended before the item was completed'],
    ]);
  });
});
