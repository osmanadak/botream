import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { MONITOR_EVENTS, MONITOR_NAMESPACE, type DashboardStats, type PaginatedExecutions, type TaskDetailDto } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
const tokens: Record<string, string> = {};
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
  for (const user of ['admin', 'developer', 'runner']) tokens[user] = (await login(app, user)).body.accessToken;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(as: string, url: string) {
  return app.inject({ method: 'GET', url, headers: bearer(tokens[as]!) });
}

/** Executions written directly: statuses and dates the scenarios need, without agents. */
async function seed(): Promise<{ invoiceId: number; reportId: number }> {
  const make = async (name: string) => {
    const task = (await app.inject({ method: 'POST', url: '/api/tasks', headers: bearer(tokens.developer!), payload: { name } })).json<TaskDetailDto>();
    await app.inject({
      method: 'POST',
      url: `/api/tasks/${task.id}/versions`,
      headers: bearer(tokens.developer!),
      payload: { baseVersionNumber: null, commands: [{ id: 'a', type: 'log', params: { message: 'x' } }] },
    });
    return app.prisma.task.findUniqueOrThrow({ where: { id: task.id } });
  };
  const invoice = await make('Invoice import');
  const report = await make('Weekly report');
  const agent = await app.prisma.agent.create({ data: { name: 'Robot', machineKey: 'machine-key-monitoring-000' } });
  const developer = await app.prisma.user.findUniqueOrThrow({ where: { username: 'developer' } });
  const runner = await app.prisma.user.findUniqueOrThrow({ where: { username: 'runner' } });
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000);
  const rows: [typeof invoice, string, typeof developer, number, number | null][] = [
    [invoice, 'Completed', developer, 1, 1200],
    [invoice, 'Completed', developer, 2, 800],
    [invoice, 'Failed', developer, 3, 500],
    [invoice, 'Failed', runner, 30, 400],
    [report, 'Cancelled', developer, 50, 100],
    [report, 'Running', runner, 0, null],
  ];
  for (const [task, status, user, hours, durationMs] of rows) {
    await app.prisma.execution.create({
      data: {
        taskId: task.id,
        taskVersionId: task.currentVersionId!,
        agentId: agent.id,
        status,
        triggeredById: user.id,
        createdAt: hoursAgo(hours),
        startedAt: hoursAgo(hours),
        completedAt: status === 'Running' ? null : hoursAgo(hours),
        durationMs,
      },
    });
  }
  return { invoiceId: invoice.id, reportId: report.id };
}

describe('execution history', () => {
  it('pages and filters, newest first', async () => {
    const { invoiceId } = await seed();
    const firstPage = (await call('admin', '/api/executions?page=1&pageSize=4')).json<PaginatedExecutions>();
    expect(firstPage.total).toBe(6);
    expect(firstPage.items).toHaveLength(4);
    expect(firstPage.items[0]!.status).toBe('Running');
    expect((await call('admin', '/api/executions?page=2&pageSize=4')).json<PaginatedExecutions>().items).toHaveLength(2);

    expect((await call('admin', '/api/executions?status=Failed')).json<PaginatedExecutions>().total).toBe(2);
    expect((await call('admin', `/api/executions?taskId=${invoiceId}`)).json<PaginatedExecutions>().total).toBe(4);
    expect((await call('admin', '/api/executions?search=report')).json<PaginatedExecutions>().total).toBe(2);
    expect((await call('admin', '/api/executions?status=Bogus')).statusCode).toBe(400);
  });

  it('shows runners only the runs they started, also for details and live logs', async () => {
    await seed();
    expect((await call('developer', '/api/executions')).json<PaginatedExecutions>().total).toBe(6);
    const own = (await call('runner', '/api/executions')).json<PaginatedExecutions>();
    expect(own.total).toBe(2);

    const others = await app.prisma.execution.findFirstOrThrow({ where: { triggeredBy: { username: 'developer' } } });
    expect((await call('runner', `/api/executions/${others.id}`)).statusCode).toBe(404);
    expect((await call('runner', `/api/executions/${others.id}/logs`)).statusCode).toBe(404);
    expect((await call('runner', `/api/executions/${own.items[0]!.id}`)).statusCode).toBe(200);

    const monitor = io(`${baseUrl}${MONITOR_NAMESPACE}`, { auth: { token: tokens.runner }, transports: ['websocket'], reconnection: false });
    sockets.push(monitor);
    await new Promise<void>((resolve) => monitor.once('connect', () => resolve()));
    expect(await monitor.emitWithAck(MONITOR_EVENTS.subscribe, others.id.toString())).toEqual({ ok: false });
    expect(await monitor.emitWithAck(MONITOR_EVENTS.subscribe, own.items[0]!.id)).toEqual({ ok: true });
  });
});

describe('dashboard', () => {
  it('summarizes runs, success rate, failures and agents', async () => {
    await seed();
    const stats = (await call('admin', '/api/dashboard/stats?days=7')).json<DashboardStats>();
    expect(stats.days).toBe(7);
    expect(stats.daily).toHaveLength(7);
    expect(stats.running).toBe(1);
    expect(stats.last24h).toEqual({ total: 3, completed: 2, failed: 1, cancelled: 0 });
    // 5 finished runs in the period: 2 completed.
    expect(stats.successRate).toBeCloseTo(2 / 5);
    expect(stats.averageDurationMs).toBe(1000);
    expect(stats.topFailures).toEqual([{ taskId: expect.any(Number), taskName: 'Invoice import', failures: 2 }]);
    expect(stats.agents).toEqual({ total: 1, online: 0, busy: 0, offline: 1 });
    expect(stats.daily.reduce((sum, day) => sum + day.completed + day.failed + day.cancelled, 0)).toBe(5);

    const runnerStats = (await call('runner', '/api/dashboard/stats')).json<DashboardStats>();
    expect(runnerStats.running).toBe(1);
    expect(runnerStats.topFailures).toEqual([{ taskId: expect.any(Number), taskName: 'Invoice import', failures: 1 }]);
  });
});
