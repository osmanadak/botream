import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  PERFORMANCE_EVENTS,
  type BusinessUnitDto,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type PerformanceReport,
  type TaskDetailDto,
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
  token = (await login(app, 'admin')).body.accessToken;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, authToken = token) {
  return app.inject({ method, url, headers: bearer(authToken), ...(payload !== undefined ? { payload: payload as object } : {}) });
}

/** A fake agent: runs `work` (which may report loop rounds), then completes after `runMs`. */
function connectAgent(name: string, work: (socket: Socket, payload: ExecuteTaskPayload) => Promise<void>, runMs = 300): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'ROBOT-PC-1', agentVersion: '1.0.0' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId: payload.executionId, status: 'Running' });
      await work(socket, payload);
      await sleep(runMs);
      await socket.emitWithAck(AGENT_EVENTS.complete, { executionId: payload.executionId, status: 'Completed' });
    })().catch(() => undefined);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function createMeasuredTask(name: string, performance: object): Promise<TaskDetailDto> {
  const created = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  await call('POST', `/api/tasks/${created.id}/versions`, { commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }], baseVersionNumber: null });
  const updated = await call('PUT', `/api/tasks/${created.id}`, { performance });
  expect(updated.statusCode).toBe(200);
  return updated.json<TaskDetailDto>();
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

describe('performance measurement', () => {
  it('manages business units and keeps the ones in use', async () => {
    const created = await call('POST', '/api/business-units', { name: 'Finance', description: 'Accounts payable' });
    expect(created.statusCode).toBe(201);
    const finance = created.json<BusinessUnitDto>();
    expect((await call('POST', '/api/business-units', { name: 'finance' })).statusCode).toBe(409);
    const hr = (await call('POST', '/api/business-units', { name: 'HR' })).json<BusinessUnitDto>();

    // Developers see the active units (for the task form), but cannot change them.
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await call('GET', '/api/business-units', undefined, developer)).json<BusinessUnitDto[]>().map((unit) => unit.name)).toEqual(['Finance', 'HR']);
    expect((await call('POST', '/api/business-units', { name: 'Sales' }, developer)).statusCode).toBe(403);

    const task = await createMeasuredTask('Book invoices', { businessUnitId: finance.id, measurePerformance: true, unitCount: 10, humanSeconds: 120 });
    expect(task.performance).toEqual({ measurePerformance: true, businessUnitId: finance.id, businessUnitName: 'Finance', unitCount: 10, humanSeconds: 120 });
    expect((await call('PUT', `/api/tasks/${task.id}`, { performance: { businessUnitId: 9999 } })).statusCode).toBe(404);

    // A unit with tasks is deactivated, an unused one deleted.
    expect((await call('DELETE', `/api/business-units/${finance.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/api/business-units/${hr.id}`)).statusCode).toBe(204);
    const all = (await call('GET', '/api/business-units?includeInactive=true')).json<BusinessUnitDto[]>();
    expect(all).toMatchObject([{ name: 'Finance', isActive: false, taskCount: 1 }]);
    expect((await call('GET', '/api/business-units')).json<BusinessUnitDto[]>()).toEqual([]);
  });

  it('records measured runs and loop rounds and reports them', async () => {
    const finance = (await call('POST', '/api/business-units', { name: 'Finance' })).json<BusinessUnitDto>();
    await call('POST', '/api/business-units', { name: 'Sales' });
    const measured = await createMeasuredTask('Book invoices', { businessUnitId: finance.id, measurePerformance: true, unitCount: 10, humanSeconds: 120 });
    const unmeasured = await createMeasuredTask('Quiet task', { measurePerformance: false });

    await connectAgent('Robot-P', async (socket, payload) => {
      if (payload.taskName !== 'Book invoices') return;
      const now = Date.now();
      await socket.emitWithAck(PERFORMANCE_EVENTS.report, {
        executionId: payload.executionId,
        entries: [
          { line: 3, startedAt: new Date(now - 5000).toISOString(), completedAt: new Date(now - 3000).toISOString(), unitCount: 1, humanSeconds: 90, businessUnit: null, succeeded: true },
          { line: 3, startedAt: new Date(now - 3000).toISOString(), completedAt: new Date(now - 1000).toISOString(), unitCount: 2, humanSeconds: 180, businessUnit: 'sales', succeeded: false },
          { line: 3, startedAt: new Date(now - 1000).toISOString(), completedAt: new Date(now).toISOString(), unitCount: 1, humanSeconds: 90, businessUnit: 'Unknown unit', succeeded: true },
        ],
      });
    });

    const run = await runToEnd(measured.id);
    expect(run.status).toBe('Completed');
    await runToEnd(unmeasured.id);
    await sleep(150); // the run record is written after the status changes

    const report = (await call('GET', '/api/performance?groupBy=businessUnit')).json<PerformanceReport>();
    // 1 run record (10 units, 1200 human s) + 3 loop rounds (4 units, 360 human s); the unknown unit falls back to the task's.
    expect(report.totals).toMatchObject({ records: 4, succeeded: 3, unitCount: 14, humanSeconds: 1560 });
    expect(report.totals.robotSeconds).toBeGreaterThan(0);
    expect(report.groups.map((group) => [group.label, group.records, group.unitCount])).toEqual(
      expect.arrayContaining([
        ['Finance', 3, 12],
        ['Sales', 1, 2],
      ]),
    );
    const runRecord = report.records.items.find((record) => record.scope === 'Task')!;
    expect(runRecord).toMatchObject({ taskName: 'Book invoices', businessUnit: 'Finance', agentName: 'Robot-P', machineName: 'ROBOT-PC-1', unitCount: 10, humanSeconds: 1200, succeeded: true, executionId: run.id });
    expect(runRecord.robotSeconds).toBeGreaterThanOrEqual(0.2);
    expect(report.records.items.filter((record) => record.scope === 'Loop').map((record) => record.line)).toEqual([3, 3, 3]);

    const byTask = (await call('GET', '/api/performance?groupBy=task&scope=Loop')).json<PerformanceReport>();
    expect(byTask.groups).toMatchObject([{ label: 'Book invoices', records: 3, unitCount: 4 }]);
    expect((await call('GET', `/api/performance?businessUnitId=${finance.id}&scope=Task`)).json<PerformanceReport>().totals.records).toBe(1);
    expect((await call('GET', '/api/performance?from=2020-01-01&to=2020-02-01')).json<PerformanceReport>().totals.records).toBe(0);
    expect((await call('GET', '/api/performance?from=2020-02-01&to=2020-01-01')).statusCode).toBe(400);

    // FTE and cost: only succeeded work counts (1200 + 90 + 90 human seconds; the failed Sales round not).
    const takenOverHours = 1380 / 3600;
    expect(report.totals.succeededHumanSeconds).toBe(1380);
    expect(report.value).toMatchObject({ fteHoursPerMonth: 160, hourlyCost: 0, currency: '', periodDays: 30, annualCostSaved: null });
    expect(report.totals.fte).toBeCloseTo(takenOverHours / ((160 * 30) / (365.25 / 12)), 6);
    expect(report.totals.costSaved).toBeNull();
    expect(report.value.annualHoursSaved).toBeCloseTo((takenOverHours * 365.25) / 30, 6);
    // The default period (the last 30 days up to tomorrow) charted per day, empty days included.
    expect(report.trend.unit).toBe('day');
    expect(report.trend.points.length).toBeGreaterThanOrEqual(30);
    expect(report.trend.points.reduce((sum, point) => sum + point.succeededHumanSeconds, 0)).toBe(1380);

    const settings = await call('PUT', '/api/settings', { values: { 'performance.fteHoursPerMonth': 100, 'performance.hourlyCost': 500, 'performance.currency': 'TRY' } });
    expect(settings.statusCode).toBe(200);
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    };
    const twoDays = (await call('GET', `/api/performance?groupBy=day&from=${day(0)}&to=${day(2)}`)).json<PerformanceReport>();
    expect(twoDays.value).toMatchObject({ fteHoursPerMonth: 100, hourlyCost: 500, currency: 'TRY' });
    expect(twoDays.totals.fte).toBeCloseTo(takenOverHours / ((100 * 2) / (365.25 / 12)), 6);
    expect(twoDays.totals.costSaved).toBeCloseTo(takenOverHours * 500, 6);
    expect(twoDays.value.annualCostSaved).toBeCloseTo(((takenOverHours * 365.25) / 2) * 500, 4);
    // A day group stands for the FTE of its own day.
    expect(twoDays.groups).toHaveLength(1);
    expect(twoDays.groups[0]!.fte).toBeCloseTo(takenOverHours / (100 / (365.25 / 12)), 6);
    expect(twoDays.trend.points.map((point) => point.period)).toEqual([day(0), day(1)]);
    expect((await call('GET', '/api/performance?from=2020-01-01&to=2021-01-01')).json<PerformanceReport>().trend).toMatchObject({ unit: 'month', points: expect.any(Array) });

    // Excel export: a real workbook with the summary, the trend and the records.
    const exported = await call('GET', '/api/performance/export?groupBy=task');
    expect(exported.statusCode).toBe(200);
    expect(exported.headers['content-type']).toContain('spreadsheetml');
    expect(exported.headers['content-disposition']).toContain('botream-performance-');
    expect(exported.rawPayload.subarray(0, 2).toString('latin1')).toBe('PK');
    const text = exported.rawPayload.toString('latin1');
    expect(text).toContain('xl/worksheets/sheet1.xml');
    expect(text).toContain('xl/worksheets/sheet2.xml');
    expect(text).toContain('xl/worksheets/sheet3.xml');

    // Only administrators see the report.
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await call('GET', '/api/performance', undefined, developer)).statusCode).toBe(403);
    expect((await call('GET', '/api/performance/export', undefined, developer)).statusCode).toBe(403);
  });
});
