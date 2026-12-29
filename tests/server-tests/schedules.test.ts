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
} from '@botream/shared';
import type { AuditService } from '../../server/src/services/audit-service.js';
import type { ExecutionService } from '../../server/src/services/execution-service.js';
import { ScheduleService } from '../../server/src/services/schedule-service.js';
import { Scheduler } from '../../server/src/services/scheduler.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  // The tests drive due schedules themselves; the app's own loop would race them.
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
    // This app runs without the scheduler loop (see beforeAll), so it reports it as unavailable.
    expect((await call('GET', '/api/schedules/status')).json()).toEqual({ schedulerAvailable: false, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });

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

  it('never gives one free agent two runs that start at the same moment', async () => {
    const task = await savedTask();
    const [first, second] = await Promise.all(
      ['First', 'Second'].map(async (name) => (await call('POST', '/api/schedules', { name, taskId: task.id, cronExpression: '0 * * * *' })).json<ScheduleDto>()),
    );
    const received: ExecuteTaskPayload[] = [];
    await connectAgent((_socket, payload) => received.push(payload));

    await Promise.all([call('POST', `/api/schedules/${first!.id}/run`), call('POST', `/api/schedules/${second!.id}/run`)]);
    const outcomes = await Promise.all([first!, second!].map((schedule) => waitForSchedule(schedule.id, (s) => s.lastStatus !== null)));
    expect(outcomes.map((s) => s.lastStatus).sort()).toEqual(['Skipped', 'Started']);
    expect(outcomes.find((s) => s.lastStatus === 'Skipped')!.lastMessage).toBe('All online robot agents are busy');
    expect(received).toHaveLength(1);
    expect(await app.prisma.execution.count()).toBe(1);
  });

  it('makes whoever changes what a schedule runs its owner, whose vault access the runs use', async () => {
    const task = await savedTask();
    const schedule = (await call('POST', '/api/schedules', { name: 'Owned', taskId: task.id, cronExpression: '0 * * * *', inputs: { mode: 'full' } })).json<ScheduleDto>();
    const admin = (await login(app, 'admin')).body.accessToken;
    const edit = (payload: object) => app.inject({ method: 'PUT', url: `/api/schedules/${schedule.id}`, headers: bearer(admin), payload });
    const owner = async () => (await app.prisma.schedule.findUniqueOrThrow({ where: { id: schedule.id }, include: { createdBy: true } })).createdBy.username;

    // Renaming, or saving the same inputs, keeps the owner.
    expect((await edit({ name: 'Renamed', inputs: { mode: 'full' } })).statusCode).toBe(200);
    expect(await owner()).toBe('developer');
    expect((await edit({ inputs: { mode: 'quick' } })).statusCode).toBe(200);
    expect(await owner()).toBe('admin');
    const audit = await app.prisma.auditLog.findFirstOrThrow({ where: { entityType: 'Schedule', action: 'SCHEDULE_UPDATE' }, orderBy: { id: 'desc' } });
    expect(audit.details).toContain('ownerChanged');

    await app.prisma.schedule.delete({ where: { id: schedule.id } });
    expect((await edit({ name: 'Gone' })).statusCode).toBe(404);
  });
});

describe('Scheduler loop', () => {
  const log = pino({ level: 'silent' });

  it('checks again when the next schedule is due, at once on wake(), and stops on close()', async () => {
    const checks: number[] = [];
    const started = Date.now();
    const scheduler = new Scheduler(log);
    // The first check says the next schedule is due in 300 ms; later ones say "nothing".
    await scheduler.start(async () => {
      checks.push(Date.now() - started);
      return checks.length === 1 ? new Date(Date.now() + 300) : null;
    });
    try {
      expect(scheduler.available).toBe(true);
      await sleep(450);
      expect(checks).toHaveLength(2);
      expect(checks[1]).toBeGreaterThanOrEqual(280);

      scheduler.wake();
      await sleep(50);
      expect(checks).toHaveLength(3);
    } finally {
      await scheduler.close();
    }
    expect(scheduler.available).toBe(false);
    scheduler.wake();
    await sleep(50);
    expect(checks).toHaveLength(3);
  });

  it('reports failures and keeps trying', async () => {
    const scheduler = new Scheduler(log);
    await scheduler.start(async () => {
      throw new Error('Database unreachable');
    });
    try {
      // Never succeeded: unavailable, with the reason for the health page.
      expect(scheduler.available).toBe(false);
      await expect(scheduler.ping()).rejects.toThrow('Database unreachable');
    } finally {
      await scheduler.close();
    }
    await expect(scheduler.ping()).rejects.toThrow('The scheduler is not running');
  });
});

describe('due schedules (SQL Server)', () => {
  /** A service whose runs start on a pretend agent, so the outcome is predictable. */
  function serviceWithFakeAgent(started: number[]): ScheduleService {
    const executions = {
      hasActiveRun: async () => false,
      startForSchedule: async ({ id }: { id: number }) => {
        started.push(id);
        return { agentName: 'Robot' };
      },
    } as unknown as ExecutionService;
    const audit = { record: async () => undefined } as unknown as AuditService;
    return new ScheduleService(app.prisma, executions, new Scheduler(pino({ level: 'silent' })), audit, 'UTC');
  }

  async function scheduleDueAt(name: string, dueAt: Date, missedExecutionPolicy: 'Skip' | 'RunOnce' = 'Skip'): Promise<number> {
    const task = await savedTask(`${name} task`);
    const schedule = (await call('POST', '/api/schedules', { name, taskId: task.id, cronExpression: '0 3 * * *', missedExecutionPolicy })).json<ScheduleDto>();
    await app.prisma.schedule.update({ where: { id: schedule.id }, data: { nextRunAt: dueAt } });
    return schedule.id;
  }

  it('runs due schedules once, catches up missed RunOnce runs and skips the rest', async () => {
    const started: number[] = [];
    const service = serviceWithFakeAgent(started);
    const now = new Date();
    const due = await scheduleDueAt('Due', new Date(now.getTime() - 10_000));
    const missedRunOnce = await scheduleDueAt('Missed once', new Date(now.getTime() - 60 * 60_000), 'RunOnce');
    const missedSkip = await scheduleDueAt('Missed skip', new Date(now.getTime() - 60 * 60_000));
    const later = await scheduleDueAt('Later', new Date(now.getTime() + 90_000));

    // Two checks at the same time (e.g. two servers): every run still starts only once.
    const [next] = await Promise.all([service.processDue(now), service.processDue(now)]);
    expect(started.sort()).toEqual([due, missedRunOnce].sort());
    expect(next?.getTime()).toBe(now.getTime() + 90_000);

    const rows = await app.prisma.schedule.findMany({ where: { id: { in: [due, missedRunOnce, missedSkip, later] } } });
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(due)).toMatchObject({ lastStatus: 'Started', lastMessage: 'Run on Robot' });
    expect(byId.get(missedRunOnce)).toMatchObject({ lastStatus: 'Started', lastMessage: 'Missed run caught up on Robot' });
    expect(byId.get(missedSkip)!.lastStatus).toBeNull();
    for (const id of [due, missedRunOnce, missedSkip]) expect(byId.get(id)!.nextRunAt!.getTime()).toBeGreaterThan(now.getTime());
  });

  it('fires a schedule at its time through the loop', async () => {
    const started: number[] = [];
    const service = serviceWithFakeAgent(started);
    const id = await scheduleDueAt('Soon', new Date(Date.now() + 1000));
    const scheduler = new Scheduler(pino({ level: 'silent' }));
    await scheduler.start(() => service.processDue());
    try {
      expect(started).toEqual([]);
      for (let attempt = 0; attempt < 30 && started.length === 0; attempt++) await sleep(100);
      expect(started).toEqual([id]);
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
