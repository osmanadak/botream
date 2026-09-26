import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  describeCron,
  nextRunTimes,
  type ExecuteTaskPayload,
  type ScheduleDto,
  type TaskDetailDto,
} from '@task1/shared';
import { Scheduler } from '../../server/src/services/scheduler.js';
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

async function savedTask(name = 'Nightly import'): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  await call('POST', `/api/tasks/${task.id}/versions`, { baseVersionNumber: null, commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }] });
  return task;
}

function connectAgent(onExecute: (socket: Socket, payload: ExecuteTaskPayload) => void): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: 'machine-key-of-scheduler'.padEnd(24, '0'), name: 'Night shift' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    onExecute(socket, payload);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function waitForSchedule(id: number, done: (schedule: ScheduleDto) => boolean): Promise<ScheduleDto> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const schedule = (await call('GET', '/api/schedules')).json<ScheduleDto[]>().find((candidate) => candidate.id === id)!;
    if (done(schedule)) return schedule;
    await sleep(100);
  }
  throw new Error('Schedule never reached the expected state');
}

describe('schedules', () => {
  it('creates schedules with validated cron expressions and next run times', async () => {
    const task = await savedTask();
    const created = await call('POST', '/api/schedules', { name: 'Every morning', taskId: task.id, cronExpression: '30 7 * * 1-5', inputs: { day: 'today' } });
    expect(created.statusCode).toBe(201);
    const schedule = created.json<ScheduleDto>();
    expect(schedule).toMatchObject({ name: 'Every morning', taskName: 'Nightly import', agentId: null, isActive: true, missedExecutionPolicy: 'Skip', inputs: { day: 'today' } });
    expect(new Date(schedule.nextRunAt!).getHours()).toBe(7);
    expect((await call('GET', '/api/schedules/status')).json()).toEqual({ schedulerAvailable: true });

    const invalid = await call('POST', '/api/schedules', { name: 'Bad', taskId: task.id, cronExpression: '61 * * * *' });
    expect(invalid.statusCode).toBe(400);
    const draft = (await call('POST', '/api/tasks', { name: 'Draft' })).json<TaskDetailDto>();
    expect((await call('POST', '/api/schedules', { name: 'Draft', taskId: draft.id, cronExpression: '* * * * *' })).statusCode).toBe(400);

    const paused = (await call('PUT', `/api/schedules/${schedule.id}`, { isActive: false })).json<ScheduleDto>();
    expect(paused.nextRunAt).toBeNull();
    expect((await call('DELETE', `/api/schedules/${schedule.id}`)).statusCode).toBe(204);
  });

  it('runs on an agent on behalf of the schedule creator and records the outcome', async () => {
    const task = await savedTask();
    const schedule = (await call('POST', '/api/schedules', { name: 'Hourly', taskId: task.id, cronExpression: '0 * * * *', inputs: { mode: 'full' } })).json<ScheduleDto>();

    // No agent online: skipped, with the reason.
    expect((await call('POST', `/api/schedules/${schedule.id}/run`)).statusCode).toBe(202);
    const skipped = await waitForSchedule(schedule.id, (s) => s.lastStatus !== null);
    expect(skipped).toMatchObject({ lastStatus: 'Skipped', lastMessage: 'No agent is online', lastExecutionId: null });

    let received: ExecuteTaskPayload | undefined;
    await connectAgent((_socket, payload) => (received = payload));
    await call('POST', `/api/schedules/${schedule.id}/run`);
    const started = await waitForSchedule(schedule.id, (s) => s.lastStatus === 'Started');
    expect(started.lastMessage).toBe('Run by hand on Night shift');
    expect(received?.inputs).toEqual({ mode: 'full' });
    const execution = await app.prisma.execution.findUniqueOrThrow({ where: { id: BigInt(started.lastExecutionId!) }, include: { triggeredBy: true } });
    expect(execution.scheduleId).toBe(schedule.id);
    expect(execution.triggeredBy?.username).toBe('developer');

    // The first run never finishes, so the next trigger is skipped rather than piling up.
    await call('POST', `/api/schedules/${schedule.id}/run`);
    const overlapping = await waitForSchedule(schedule.id, (s) => s.lastMessage === 'The previous run is still going');
    expect(overlapping.lastStatus).toBe('Skipped');
  });
});

describe('Scheduler (BullMQ)', () => {
  it('fires cron jobs through Redis and removes stale ones on sync', async () => {
    const triggered: number[] = [];
    const scheduler = new Scheduler('redis://127.0.0.1:6379', `task1test-${Date.now()}`, 'UTC', pino({ level: 'silent' }));
    // Six fields (with seconds) are fine for BullMQ; the API only accepts five.
    await scheduler.start(async (id) => void triggered.push(id), async () => [{ id: 7, cronExpression: '* * * * * *' }]);
    try {
      for (let attempt = 0; attempt < 50 && !triggered.includes(7); attempt++) await sleep(100);
      expect(scheduler.available).toBe(true);
      expect(triggered).toContain(7);

      await scheduler.remove(7);
      const count = triggered.length;
      await sleep(2200);
      expect(triggered.length).toBeLessThanOrEqual(count + 1); // at most one already queued
    } finally {
      await scheduler.close();
    }
  });
});

describe('cron helpers', () => {
  it.each([
    ['* * * * *', 'Every minute'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['5 * * * *', 'Every hour at minute 5'],
    ['0 8 * * *', 'Every day at 08:00'],
    ['30 7 * * 1-5', 'Weekdays at 07:30'],
    ['0 9 * * 1,3', 'Every Monday, Wednesday at 09:00'],
    ['0 6 1 * *', 'Every month on day 1 at 06:00'],
    ['0 6 1 1 *', 'Custom schedule'],
    ['bad', 'Invalid schedule'],
  ])('describes %s', (expression, text) => {
    expect(describeCron(expression)).toBe(text);
  });

  it('lists the next run times', () => {
    const runs = nextRunTimes('0 8 * * *', 2, new Date('2026-01-01T07:00:00Z'), 'UTC');
    expect(runs.map((run) => run.toISOString())).toEqual(['2026-01-01T08:00:00.000Z', '2026-01-02T08:00:00.000Z']);
  });
});
