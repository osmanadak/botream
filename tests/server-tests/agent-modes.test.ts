import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import { AGENT_NAMESPACE, type AdminAgentDto, type ScheduleDto, type TaskDetailDto } from '@botream/shared';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

describe('robot and workstation agents', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let admin: string;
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
    admin = (await login(app, 'admin')).body.accessToken;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  const call = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });

  async function savedTask(token: string): Promise<TaskDetailDto> {
    const task = (await call(token, 'POST', '/api/tasks', { name: `Task ${randomUUID().slice(0, 8)}` })).json<TaskDetailDto>();
    await call(token, 'POST', `/api/tasks/${task.id}/versions`, { baseVersionNumber: null, commands: [{ id: 'a', type: 'log', params: { message: 'hi' } }] });
    return task;
  }

  /** `unattended` as the agent reports it; left out like an older agent (counted as a robot). */
  function connectAgent(name: string, unattended?: boolean): Promise<Socket> {
    const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
      auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-${name}`.padEnd(24, '0'), name, ...(unattended !== undefined ? { unattended } : {}) },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }

  it('keeps workstation agents to runs that task authors start by hand', async () => {
    await connectAgent('Desk-2', false);
    const deskId = (await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>().find((agent) => agent.name === 'Desk-2')!.id;
    const developer = (await login(app, 'developer')).body.accessToken;
    const runner = (await login(app, 'runner')).body.accessToken;
    const task = await savedTask(developer);

    // Schedules and triggers need robot agents.
    const schedule = await call(developer, 'POST', '/api/schedules', { name: 'Nightly', taskId: task.id, agentId: deskId, cronExpression: '0 3 * * *' });
    expect(schedule.statusCode).toBe(400);
    expect(schedule.json<{ message: string }>().message).toBe(
      "'Desk-2' is a workstation agent. Schedules run on unattended robot agents: choose a robot agent",
    );
    const trigger = await call(developer, 'POST', '/api/triggers', { name: 'Hook', type: 'webhook', taskId: task.id, agentId: deskId });
    expect(trigger.json<{ message: string }>().message).toMatch(/^'Desk-2' is a workstation agent\. Triggers run on unattended robot agents/);

    // A schedule for any agent does not pick the workstation.
    const anyAgent = (await call(developer, 'POST', '/api/schedules', { name: 'Any', taskId: task.id, cronExpression: '0 3 * * *' })).json<ScheduleDto>();
    await call(developer, 'POST', `/api/schedules/${anyAgent.id}/run`);
    let saved = await app.prisma.schedule.findUniqueOrThrow({ where: { id: anyAgent.id } });
    for (let attempt = 0; attempt < 40 && saved.lastStatus === null; attempt++) {
      await sleep(50);
      saved = await app.prisma.schedule.findUniqueOrThrow({ where: { id: anyAgent.id } });
    }
    expect(saved).toMatchObject({ lastStatus: 'Skipped', lastMessage: 'No approved robot agent is online' });

    // By hand: users who edit tasks may use it, others may not.
    const refused = await call(runner, 'POST', '/api/executions', { taskId: task.id, agentId: deskId });
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ message: string }>().message).toBe("'Desk-2' is a workstation agent: only users who edit tasks run tasks on it. Choose an unattended robot agent");
    expect((await call(runner, 'POST', '/api/executions', { taskId: task.id })).json<{ message: string }>().message).toBe('No approved robot agent is online');
    // A workstation is its owner's (see agent-access.test.ts): without one only agent managers use it.
    expect((await call(developer, 'POST', '/api/executions', { taskId: task.id, agentId: deskId })).statusCode).toBe(403);
    const owner = await app.prisma.user.findUniqueOrThrow({ where: { username: 'developer' } });
    await app.prisma.agent.update({ where: { id: deskId }, data: { ownerUserId: owner.id } });
    expect((await call(developer, 'POST', '/api/executions', { taskId: task.id, agentId: deskId })).statusCode).toBe(201);
  });

  it('approves a workstation reinstalled as a robot without asking again', async () => {
    const desk = await connectAgent('Desk-1', false);
    desk.disconnect();
    await connectAgent('Desk-1', true);
    await connectAgent('Robot-1'); // an older agent that does not say counts as a robot
    const agents = (await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>().map((agent) => [agent.name, agent.mode, agent.approvalStatus]);
    expect(agents).toEqual([
      ['Desk-1', 'robot', 'Approved'],
      ['Robot-1', 'unknown', 'Approved'],
    ]);
  });
});
