import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import pino from 'pino';
import { io, type Socket } from 'socket.io-client';
import { AGENT_EVENTS, AGENT_NAMESPACE, wakeTargetsOf, type AdminAgentDto, type AgentWakePayload, type ScheduleDto, type TaskDetailDto } from '@botream/shared';
import type { AuditService } from '../../server/src/services/audit-service.js';
import type { ExecutionService } from '../../server/src/services/execution-service.js';
import { formatMinutes, ScheduleService } from '../../server/src/services/schedule-service.js';
import { Scheduler } from '../../server/src/services/scheduler.js';
import { magicPacket, WakeService, type WakeSender } from '../../server/src/services/wake-service.js';
import type { RealtimeHub } from '../../server/src/socket/realtime-hub.js';
import { AppError } from '../../server/src/utils/errors.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

const sent: { packet: Buffer; address: string; port: number }[] = [];
const recorder: WakeSender = {
  send: async (packet, address, port) => {
    sent.push({ packet, address, port });
  },
};

let app: FastifyInstance;
let baseUrl: string;
let token: string;
const sockets: Socket[] = [];
const log = pino({ level: 'silent' });

beforeAll(async () => {
  app = await createTestApp({ scheduler: false, wakeSender: recorder });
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
  sent.length = 0;
  token = (await login(app, 'admin')).body.accessToken;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

function connectAgent(name: string, wake: unknown, onWake?: (payload: AgentWakePayload) => void): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, ...(wake !== undefined ? { wake } : {}) },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  if (onWake) socket.on(AGENT_EVENTS.wake, onWake);
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

async function agentByName(name: string): Promise<AdminAgentDto> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const agent = (await call('GET', '/api/admin/agents')).json<AdminAgentDto[]>().find((candidate) => candidate.name === name);
    if (agent) return agent;
    await sleep(50);
  }
  throw new Error(`Agent ${name} never registered`);
}

async function savedTask(name: string): Promise<TaskDetailDto> {
  const task = (await call('POST', '/api/tasks', { name })).json<TaskDetailDto>();
  await call('POST', `/api/tasks/${task.id}/versions`, { baseVersionNumber: null, commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }] });
  return task;
}

describe('Wake-on-LAN', () => {
  it('builds magic packets and keeps only usable cards from the handshake', () => {
    const packet = magicPacket('00:11:22:aa:BB:cc');
    expect(packet).toHaveLength(102);
    expect(packet.subarray(0, 6).toString('hex')).toBe('ffffffffffff');
    expect(packet.subarray(96).toString('hex')).toBe('001122aabbcc');
    expect(() => magicPacket('00:11:22')).toThrow('Invalid MAC address');

    expect(
      wakeTargetsOf([
        { mac: '00-11-22-aa-bb-cc', broadcast: '10.0.5.255' },
        { mac: '00:11:22:AA:BB:CC', broadcast: '10.0.5.255' },
        { mac: 'not a mac', broadcast: '10.0.5.255' },
        { mac: '00:11:22:33:44:55', broadcast: 'nowhere' },
      ]),
    ).toEqual([{ mac: '00:11:22:AA:BB:CC', broadcast: '10.0.5.255' }]);
    expect(wakeTargetsOf('garbage')).toEqual([]);
  });

  it('wakes an offline agent from the server and through an online agent of its network (audited)', async () => {
    const sleeperSocket = await connectAgent('Sleeper', [{ mac: '00:11:22:33:44:55', broadcast: '10.0.5.255' }, { mac: 'bad' }]);
    const sleeper = await agentByName('Sleeper');
    expect(sleeper.canWake).toBe(true);
    // Online: there is nothing to wake.
    expect((await call('POST', `/api/admin/agents/${sleeper.id}/wake`)).statusCode).toBe(409);
    sleeperSocket.disconnect();
    for (let attempt = 0; attempt < 40 && (await agentByName('Sleeper')).status !== 'Offline'; attempt++) await sleep(50);

    const relayed: AgentWakePayload[] = [];
    await connectAgent('Neighbor', [{ mac: '66:77:88:99:AA:BB', broadcast: '10.0.5.255' }], (payload) => relayed.push(payload));
    await connectAgent('Elsewhere', [{ mac: '66:77:88:99:AA:CC', broadcast: '192.168.1.255' }], (payload) => relayed.push(payload));
    await agentByName('Elsewhere');

    const woken = await call('POST', `/api/admin/agents/${sleeper.id}/wake`);
    expect(woken.statusCode).toBe(200);
    expect(woken.json()).toEqual({ sent: true, relays: 1 });
    expect(sent.map((entry) => `${entry.address}:${entry.port}`).sort()).toEqual(['10.0.5.255:9', '255.255.255.255:9']);
    expect(sent[0]!.packet.equals(magicPacket('00:11:22:33:44:55'))).toBe(true);
    for (let attempt = 0; attempt < 40 && relayed.length === 0; attempt++) await sleep(25);
    expect(relayed).toEqual([{ targets: [{ mac: '00:11:22:33:44:55', broadcast: '10.0.5.255' }] }]);

    const audit = await app.prisma.auditLog.findFirst({ where: { action: 'AGENT_WAKE' } });
    expect(audit?.entityId).toBe(String(sleeper.id));

    // An agent that never reported its cards (an older agent) cannot be woken.
    const oldSocket = await connectAgent('Old', undefined);
    const old = await agentByName('Old');
    expect(old.canWake).toBe(false);
    oldSocket.disconnect();
    for (let attempt = 0; attempt < 40 && (await agentByName('Old')).status !== 'Offline'; attempt++) await sleep(50);
    const refused = await call('POST', `/api/admin/agents/${old.id}/wake`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ message: string }>().message).toContain('has not reported its network cards');
  });
});

describe('runs waiting for an agent', () => {
  /** Starting fails with "offline" while `online` is false. */
  function service(state: { online: boolean; started: number[]; woken: number[][] }): ScheduleService {
    const executions = {
      hasActiveRun: async () => false,
      startForSchedule: async ({ id }: { id: number }) => {
        if (!state.online) throw AppError.conflict("Agent 'Sleeper' is offline");
        state.started.push(id);
        return { agentName: 'Sleeper' };
      },
    } as unknown as ExecutionService;
    const audit = { record: async () => undefined } as unknown as AuditService;
    const wake = {
      wake: async (ids: readonly number[]) => {
        state.woken.push([...ids]);
        return { agents: ['Sleeper'], relays: 0 };
      },
    };
    return new ScheduleService(app.prisma, executions, new Scheduler(log), audit, 'UTC', wake);
  }

  async function scheduleDue(name: string, settings: { waitForAgentMinutes: number; wakeAgents?: boolean; agentId?: number }): Promise<number> {
    const task = await savedTask(`${name} task`);
    const created = await call('POST', '/api/schedules', { name, taskId: task.id, cronExpression: '0 3 * * *', ...settings });
    expect(created.statusCode).toBe(201);
    const schedule = created.json<ScheduleDto>();
    await app.prisma.schedule.update({ where: { id: schedule.id }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    return schedule.id;
  }

  async function dto(id: number): Promise<ScheduleDto> {
    return (await call('GET', '/api/schedules')).json<ScheduleDto[]>().find((schedule) => schedule.id === id)!;
  }

  it('waits, wakes the target agent, and starts when an agent becomes available', async () => {
    await connectAgent('Sleeper', [{ mac: '00:11:22:33:44:55', broadcast: '10.0.5.255' }]);
    const agent = await agentByName('Sleeper');
    const state = { online: false, started: [] as number[], woken: [] as number[][] };
    const schedules = service(state);
    const id = await scheduleDue('Night run', { waitForAgentMinutes: 30, wakeAgents: true, agentId: agent.id });
    const skipping = await scheduleDue('No waiting', { waitForAgentMinutes: 0 });

    const next = await schedules.processDue();
    const waiting = await dto(id);
    expect(waiting).toMatchObject({ lastStatus: 'Waiting', waitForAgentMinutes: 30, wakeAgents: true });
    expect(waiting.lastMessage).toBe("Waiting up to 30 min for an agent: Agent 'Sleeper' is offline (machine woken with Wake-on-LAN)");
    expect(waiting.waitingSince).not.toBeNull();
    expect(state.woken).toEqual([[agent.id]]);
    // The next check is the retry, well before tomorrow's run.
    expect(next!.getTime() - Date.now()).toBeLessThan(20_000);
    expect(await dto(skipping)).toMatchObject({ lastStatus: 'Skipped', lastMessage: "Agent 'Sleeper' is offline", waitingSince: null });

    // A retry while still offline keeps waiting, without waking again so soon.
    await app.prisma.schedule.update({ where: { id }, data: { retryAt: new Date(Date.now() - 1) } });
    await schedules.processDue();
    expect((await dto(id)).lastStatus).toBe('Waiting');
    expect(state.woken).toHaveLength(1);

    // The agent connects: the waiting run tries again at once and starts.
    state.online = true;
    await schedules.agentAvailable();
    await schedules.processDue();
    const started = await dto(id);
    expect(state.started).toEqual([id]);
    expect(started).toMatchObject({ lastStatus: 'Started', lastMessage: 'Run on Sleeper after waiting 1 min', waitingSince: null });
    const row = await app.prisma.schedule.findUniqueOrThrow({ where: { id } });
    expect(row.retryAt).toBeNull();
    expect(row.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('gives up when the wait is over, and a run by hand does not end the wait', async () => {
    const state = { online: false, started: [] as number[], woken: [] as number[][] };
    const schedules = service(state);
    const id = await scheduleDue('Short wait', { waitForAgentMinutes: 15 });
    await schedules.processDue();
    expect((await dto(id)).lastStatus).toBe('Waiting');
    expect(state.woken).toEqual([]);

    await schedules.trigger(id, 'manual');
    expect(await dto(id)).toMatchObject({ lastStatus: 'Skipped', lastMessage: "Agent 'Sleeper' is offline" });
    expect((await dto(id)).waitingSince).not.toBeNull();

    await app.prisma.schedule.update({ where: { id }, data: { waitingSince: new Date(Date.now() - 16 * 60_000), retryAt: new Date(Date.now() - 1) } });
    await schedules.processDue();
    expect(await dto(id)).toMatchObject({ lastStatus: 'Skipped', lastMessage: 'No agent became free within 15 min', waitingSince: null });
    expect(state.started).toEqual([]);
  });

  it('drops a waiting run when the schedule is switched off, and refuses waking "any agent"', async () => {
    const state = { online: false, started: [] as number[], woken: [] as number[][] };
    const id = await scheduleDue('Switched off', { waitForAgentMinutes: 60 });
    await service(state).processDue();
    expect((await call('PUT', `/api/schedules/${id}`, { isActive: false })).json<ScheduleDto>()).toMatchObject({
      lastStatus: 'Skipped',
      lastMessage: 'The schedule changed while the run waited for an agent',
      waitingSince: null,
    });

    const task = await savedTask('Any agent');
    const refused = await call('POST', '/api/schedules', { name: 'Wake anyone', taskId: task.id, cronExpression: '0 3 * * *', wakeAgents: true, waitForAgentMinutes: 30 });
    expect(refused.statusCode).toBe(400);
    expect((await call('PUT', `/api/schedules/${id}`, { wakeAgents: true })).statusCode).toBe(400);
  });

  it('formats waiting times', () => {
    expect([5, 60, 90, 1440].map(formatMinutes)).toEqual(['5 min', '1 h', '1 h 30 min', '24 h']);
  });
});

describe('WakeService', () => {
  it('only wakes offline agents with known cards and spreads relays over networks', async () => {
    const make = async (name: string, wake: string | null) =>
      (await app.prisma.agent.create({ data: { name, machineKey: `key-${name}`.padEnd(24, '0'), wakeTargetsJson: wake } })).id;
    const card = (mac: string, broadcast: string) => JSON.stringify([{ mac, broadcast }]);
    const asleep = await make('Asleep', card('00:00:00:00:00:01', '10.1.1.255'));
    const awake = await make('Awake', card('00:00:00:00:00:02', '10.1.1.255'));
    const relays = await Promise.all(['R1', 'R2', 'R3'].map((name, index) => make(name, card(`00:00:00:00:01:0${index}`, '10.1.1.255'))));
    const unknown = await make('Unknown', null);
    const online = new Set([awake, ...relays]);
    const emitted: number[] = [];
    const hub = {
      isAgentConnected: (id: number) => online.has(id),
      connectedAgentIds: () => [...online],
      emitToAgent: (id: number) => {
        emitted.push(id);
        return true;
      },
    } as unknown as RealtimeHub;

    const result = await new WakeService(app.prisma, hub, log, recorder).wake([asleep, awake, unknown]);
    expect(result.agents).toEqual(['Asleep']);
    // Two relays per network are enough.
    expect(result.relays).toBe(2);
    expect(emitted).toHaveLength(2);
    expect(await new WakeService(app.prisma, hub, log, recorder).wake([awake])).toEqual({ agents: [], relays: 0 });
  });
});
