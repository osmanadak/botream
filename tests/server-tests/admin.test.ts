import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  SERVER_MAIL_EVENTS,
  AGENT_NAMESPACE,
  type AdminAgentDto,
  type AgentGroupDto,
  type Command,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type ExecutionLogDto,
  type PaginatedAuditLogs,
  type RoleDto,
  type ScheduleDto,
  type SettingDto,
  type SystemHealth,
  type TaskDetailDto,
} from '@botream/shared';
import { smtpSecure, type MailMessage } from '../../server/src/services/mail-service.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, sleep } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
let admin: string;
let developer: string;
const sockets: Socket[] = [];
/** Approval statuses each fake agent was told, in order. */
const approvals = new Map<Socket, string[]>();

/** Messages "sent" through the fake SMTP transport; `mailError` makes the next sends fail. */
const sentMail: { host: string; message: MailMessage }[] = [];
let mailError: string | null = null;

beforeAll(async () => {
  app = await createTestApp({
    mailTransport: async (smtp, message) => {
      if (mailError) throw new Error(mailError);
      sentMail.push({ host: smtp['smtp.host'], message });
    },
  });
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
  developer = (await login(app, 'developer')).body.accessToken;
  sentMail.length = 0;
  mailError = null;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

const saveSettings = (values: Record<string, boolean | number | string>) => call(admin, 'PUT', '/api/settings', { values });

type AgentBehaviour = (socket: Socket, payload: ExecuteTaskPayload) => void;

function connectAgent(name: string, onExecute: AgentBehaviour = finishWith('Completed')): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name, machineName: 'TEST-PC' },
    transports: ['websocket'],
    reconnection: false,
  });
  sockets.push(socket);
  approvals.set(socket, []);
  socket.on(AGENT_EVENTS.approval, (payload: { status: string }) => approvals.get(socket)?.push(payload.status));
  socket.on(AGENT_EVENTS.execute, (payload: ExecuteTaskPayload, ack: (reply: unknown) => void) => {
    ack({ accepted: true });
    onExecute(socket, payload);
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

function finishWith(status: 'Completed' | 'Failed', levels: ('Debug' | 'Info')[] = ['Info']): AgentBehaviour {
  return (socket, { executionId }) => {
    void (async () => {
      await socket.emitWithAck(AGENT_EVENTS.status, { executionId, status: 'Running' });
      await socket.emitWithAck(AGENT_EVENTS.log, {
        executionId,
        entries: levels.map((level) => ({ timestamp: new Date().toISOString(), level, message: `${level} line`, line: 1, commandType: 'log' })),
      });
      await socket.emitWithAck(AGENT_EVENTS.complete, {
        executionId,
        status,
        ...(status === 'Failed' ? { error: { message: 'Element not found', line: 1 } } : {}),
      });
    })().catch(() => undefined);
  };
}

async function createSavedTask(name: string): Promise<TaskDetailDto> {
  const commands: Command[] = [{ id: 'a', type: 'log', params: { message: 'hello' } }];
  const task = (await call(developer, 'POST', '/api/tasks', { name })).json<TaskDetailDto>();
  return (await call(developer, 'POST', `/api/tasks/${task.id}/versions`, { commands, baseVersionNumber: null })).json<TaskDetailDto>();
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, what: string): Promise<T> {
  for (let attempt = 0; attempt < 80; attempt++) {
    const value = await read();
    if (done(value)) return value;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const waitForFinished = (id: string) =>
  waitFor(
    async () => (await call(developer, 'GET', `/api/executions/${id}`)).json<ExecutionDto>(),
    (execution) => !['Pending', 'Running'].includes(execution.status),
    'the execution to finish',
  );

async function agentByName(name: string): Promise<AdminAgentDto> {
  const agents = (await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>();
  const agent = agents.find((entry) => entry.name === name);
  if (!agent) throw new Error(`Agent ${name} not found`);
  return agent;
}

describe('system settings', () => {
  it('lists defaults, validates changes and is admin only', async () => {
    const defaults = (await call(admin, 'GET', '/api/settings')).json<SettingDto[]>();
    expect(defaults.find((setting) => setting.key === 'executions.retentionDays')).toMatchObject({ value: 90, isDefault: true });
    expect((await call(developer, 'GET', '/api/settings')).statusCode).toBe(403);

    expect((await saveSettings({ 'no.such.setting': true })).statusCode).toBe(400);
    expect((await saveSettings({ 'executions.retentionDays': -1 })).statusCode).toBe(400);
    expect((await saveSettings({ 'audit.retentionDays': 10 })).statusCode).toBe(400);
    expect((await saveSettings({ 'notifications.scheduleFailureEmails': 'ops@company.com, not-an-email' })).statusCode).toBe(400);
    // Nothing was written by the invalid requests.
    // (resetData stores agents.requireApproval for the other tests.)
    expect((await call(admin, 'GET', '/api/settings')).json<SettingDto[]>().filter((setting) => setting.key !== 'agents.requireApproval').every((setting) => setting.isDefault)).toBe(true);

    const saved = await saveSettings({ 'executions.retentionDays': 30, 'smtp.host': ' smtp.test.local ' });
    expect(saved.statusCode).toBe(200);
    const settings = saved.json<SettingDto[]>();
    expect(settings.find((setting) => setting.key === 'executions.retentionDays')).toMatchObject({ value: 30, isDefault: false, updatedBy: 'admin' });
    expect(settings.find((setting) => setting.key === 'smtp.host')?.value).toBe('smtp.test.local');
  });

  it('never returns or audits the SMTP password', async () => {
    const secret = 'Sup3r-Secret-Mail';
    await saveSettings({ 'smtp.password': secret });
    const response = await call(admin, 'GET', '/api/settings');
    expect(response.body).not.toContain(secret);
    expect(response.json<SettingDto[]>().find((setting) => setting.key === 'smtp.password')).toMatchObject({ value: null, hasValue: true });

    const audit = await call(admin, 'GET', '/api/audit-logs?action=SETTINGS_UPDATE');
    expect(audit.body).not.toContain(secret);
    expect(audit.json<PaginatedAuditLogs>().items[0]?.details).toEqual({ 'smtp.password': '(changed)' });
    const stored = await app.prisma.systemSetting.findUnique({ where: { settingKey: 'smtp.password' } });
    expect(stored?.settingValue).not.toContain(secret);

    await saveSettings({ 'smtp.password': '' });
    expect((await call(admin, 'GET', '/api/settings')).json<SettingDto[]>().find((setting) => setting.key === 'smtp.password')?.hasValue).toBe(false);
  });

  it('sends a test email through the configured server and reports SMTP errors', async () => {
    const unconfigured = await call(admin, 'POST', '/api/settings/mail/test', { to: 'me@company.com' });
    expect(unconfigured.statusCode).toBe(400);
    expect(unconfigured.json<{ message: string }>().message).toMatch(/not configured/);

    await saveSettings({ 'smtp.host': 'smtp.test.local', 'smtp.from': 'robots@company.com', 'smtp.password': 'pw' });
    expect((await call(admin, 'POST', '/api/settings/mail/test', { to: 'me@company.com' })).statusCode).toBe(204);
    expect(sentMail).toEqual([{ host: 'smtp.test.local', message: expect.objectContaining({ to: ['me@company.com'], subject: 'Botream test email' }) }]);

    mailError = '535 Authentication failed';
    const refused = await call(admin, 'POST', '/api/settings/mail/test', { to: 'me@company.com' });
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ message: string }>().message).toContain('535 Authentication failed');
  });

  it('drops debug log lines when they should not be kept', async () => {
    const task = await createSavedTask('Chatty');
    await connectAgent('Robot-Logs', finishWith('Completed', ['Debug', 'Info']));
    await saveSettings({ 'executions.storeDebugLogs': false });

    const started = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    await waitForFinished(started.id);
    const logs = (await call(developer, 'GET', `/api/executions/${started.id}/logs`)).json<ExecutionLogDto[]>();
    expect(logs.map((log) => log.level)).toEqual(['Info']);
  });

  it('deletes executions and audit entries past their retention', async () => {
    const task = await createSavedTask('Old runs');
    await connectAgent('Robot-Retention');
    const oldRun = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    await waitForFinished(oldRun.id);
    const newRun = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>().id;
    await waitForFinished(newRun);
    const longAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    await app.prisma.execution.update({ where: { id: BigInt(oldRun.id) }, data: { createdAt: longAgo } });
    await app.prisma.auditLog.create({ data: { action: 'LOGIN_SUCCESS', entityType: 'User', timestamp: longAgo } });

    // Forever: nothing goes.
    await saveSettings({ 'executions.retentionDays': 0 });
    expect((await call(admin, 'POST', '/api/settings/retention/run')).json()).toEqual({ executionsDeleted: 0, logsDeleted: 0, auditEntriesDeleted: 0 });

    await saveSettings({ 'executions.retentionDays': 30, 'audit.retentionDays': 30 });
    const result = (await call(admin, 'POST', '/api/settings/retention/run')).json<{ executionsDeleted: number; logsDeleted: number; auditEntriesDeleted: number }>();
    expect(result).toEqual({ executionsDeleted: 1, logsDeleted: 1, auditEntriesDeleted: 1 });
    expect((await call(developer, 'GET', `/api/executions/${oldRun.id}`)).statusCode).toBe(404);
    expect((await call(developer, 'GET', `/api/executions/${newRun}`)).statusCode).toBe(200);
  });

  it('emails the recipients when a scheduled run fails', async () => {
    const task = await createSavedTask('Nightly');
    await connectAgent('Robot-Night', finishWith('Failed'));
    await saveSettings({
      'smtp.host': 'smtp.test.local',
      'smtp.from': 'robots@company.com',
      'notifications.scheduleFailureEmails': 'ops@company.com; lead@company.com',
    });

    // A run started by hand does not notify; a scheduled one does.
    const manual = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    await waitForFinished(manual.id);
    expect(sentMail).toHaveLength(0);

    const schedule = (await call(developer, 'POST', '/api/schedules', { name: 'Nightly run', taskId: task.id, cronExpression: '0 3 * * *' })).json<ScheduleDto>();
    expect((await call(developer, 'POST', `/api/schedules/${schedule.id}/run`)).statusCode).toBe(202);
    const [mail] = await waitFor(async () => sentMail, (sent) => sent.length > 0, 'the failure email');
    expect(mail?.message.to).toEqual(['ops@company.com', 'lead@company.com']);
    expect(mail?.message.subject).toBe('Scheduled run failed: Nightly');
    expect(mail?.message.text).toContain('Element not found');
    await call(developer, 'DELETE', `/api/schedules/${schedule.id}`);

    // Runs started by hand too, when that is on.
    await saveSettings({ 'notifications.manualRunFailures': true });
    sentMail.length = 0;
    const byHand = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    await waitForFinished(byHand.id);
    const [manualMail] = await waitFor(async () => sentMail, (sent) => sent.length > 0, 'the failure email of a manual run');
    expect(manualMail?.message.subject).toBe('Run failed: Nightly');
    expect(manualMail?.message.text).toContain('Started by: developer');
  });

  it('sends the mail command of a running task with the mail settings, only for the agent that runs it', async () => {
    const task = await createSavedTask('Mailer');
    const replies: unknown[] = [];
    const mail = (executionId: string) => ({
      executionId,
      to: ['a@company.com', 'Boss <b@company.com>'],
      subject: 'Report',
      body: '<b>Done</b>',
      html: true,
      attachments: [{ name: 'report.txt', data: Buffer.from('numbers').toString('base64') }],
    });
    await connectAgent('Robot-Mail', (socket, { executionId }) => {
      void (async () => {
        await socket.emitWithAck(AGENT_EVENTS.status, { executionId, status: 'Running' });
        replies.push(await socket.emitWithAck(SERVER_MAIL_EVENTS.send, mail(executionId)));
        await saveSettings({ 'smtp.host': 'smtp.test.local', 'smtp.from': 'robots@company.com' });
        replies.push(await socket.emitWithAck(SERVER_MAIL_EVENTS.send, mail(executionId)));
        replies.push(await socket.emitWithAck(SERVER_MAIL_EVENTS.send, mail('999999')));
        // Another sender address: sent from the settings' address, the requested one is the reply address.
        replies.push(await socket.emitWithAck(SERVER_MAIL_EVENTS.send, { ...mail(executionId), from: 'The CEO <ceo@company.com>' }));
        await saveSettings({ 'smtp.allowAnyFrom': true });
        replies.push(await socket.emitWithAck(SERVER_MAIL_EVENTS.send, { ...mail(executionId), from: 'The CEO <ceo@company.com>' }));
        await socket.emitWithAck(AGENT_EVENTS.complete, { executionId, status: 'Completed' });
      })().catch(() => undefined);
    });

    const run = (await call(developer, 'POST', '/api/executions', { taskId: task.id })).json<ExecutionDto>();
    await waitForFinished(run.id);
    expect(replies[0]).toEqual({ ok: false, reason: expect.stringContaining('Mail is not set up on the Botream server') });
    expect(replies[1]).toEqual({ ok: true, server: 'smtp.test.local' });
    expect(replies[2]).toEqual({ ok: false, reason: 'The execution is not running on this agent' });
    const [sent] = sentMail;
    expect(sent?.message).toMatchObject({ to: ['a@company.com', 'Boss <b@company.com>'], subject: 'Report', text: '<b>Done</b>', html: true });
    expect(sent?.message.attachments?.[0]).toMatchObject({ filename: 'report.txt' });
    expect(sent?.message.attachments?.[0]?.content.toString()).toBe('numbers');
    expect(sentMail[1]?.message).toMatchObject({ from: '"The CEO" <robots@company.com>', replyTo: ['ceo@company.com'] });
    expect(sentMail[2]?.message).toMatchObject({ from: 'The CEO <ceo@company.com>' });
  });

  it('always uses TLS from the start on port 465 and STARTTLS on 587', () => {
    expect(smtpSecure(465, false)).toBe(true);
    expect(smtpSecure(587, true)).toBe(false);
    expect(smtpSecure(25, false)).toBe(false);
    expect(smtpSecure(2465, true)).toBe(true);
  });
});

describe('agent administration', () => {
  it("answers the agent installer's connection test without a user, checking the token and the name", async () => {
    const check = (payload: object) => app.inject({ method: 'POST', url: '/api/agents/installation-check', payload });
    await connectAgent('Robot-Taken');

    const wrong = await check({ token: 'not-the-token', name: 'Robot-X' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json<{ message: string }>().message).toBe('The registration token is not correct');
    const audit = (await call(admin, 'GET', '/api/audit-logs?action=AGENT_CONNECT_REJECTED')).json<PaginatedAuditLogs>();
    expect(audit.items[0]?.details).toMatchObject({ reason: 'invalid token (installer check)', name: 'Robot-X' });

    expect((await check({ token: TEST_AGENT_TOKEN, name: 'Robot-X' })).json()).toEqual({ nameAvailable: true, requiresApproval: false });
    expect((await check({ token: TEST_AGENT_TOKEN, name: 'Robot-Taken' })).json()).toMatchObject({ nameAvailable: false });
    // The same machine reinstalling keeps its name.
    const own = await check({ token: TEST_AGENT_TOKEN, name: 'Robot-Taken', machineKey: 'machine-key-of-Robot-Taken'.padEnd(24, '0') });
    expect(own.json()).toEqual({ nameAvailable: true, requiresApproval: false });

    await saveSettings({ 'agents.requireApproval': true });
    expect((await check({ token: TEST_AGENT_TOKEN, name: 'Robot-Y' })).json()).toMatchObject({ requiresApproval: true });
    expect((await check({ token: TEST_AGENT_TOKEN })).statusCode).toBe(400);
  });

  it('offers no agent installer when the server has none to download', async () => {
    const response = await call(admin, 'GET', '/api/admin/agents/installer');
    expect(response.json()).toEqual({ installer: null });
    expect((await call(developer, 'GET', '/api/admin/agents/installer')).statusCode).toBe(403);
  });

  it('tells self-updating agents whether to update, without a user', async () => {
    const update = () => app.inject({ method: 'GET', url: '/api/agents/update' });
    expect((await update()).json()).toEqual({ autoUpdate: true, installer: null });
    await saveSettings({ 'agents.autoUpdate': false });
    expect((await update()).json()).toEqual({ autoUpdate: false, installer: null });
  });

  it('holds new agents for approval when required, then runs on them once approved', async () => {
    await connectAgent('Robot-Old');
    await saveSettings({ 'agents.requireApproval': true });
    const newAgent = await connectAgent('Robot-New');
    expect((await agentByName('Robot-Old')).approvalStatus).toBe('Approved'); // known before the setting
    const pending = await agentByName('Robot-New');
    expect(pending).toMatchObject({ approvalStatus: 'Pending', status: 'Online', isActive: true });

    const task = await createSavedTask('Approval');
    const refused = await call(developer, 'POST', '/api/executions', { taskId: task.id, agentId: pending.id });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ message: string }>().message).toBe("Agent 'Robot-New' is not approved");

    expect((await call(developer, 'PUT', `/api/admin/agents/${pending.id}`, { approvalStatus: 'Approved' })).statusCode).toBe(403);
    await waitFor(async () => approvals.get(newAgent) ?? [], (told) => told.length > 0, 'the approval notice');
    expect(approvals.get(newAgent)).toEqual(['Pending']);
    const approved = await call(admin, 'PUT', `/api/admin/agents/${pending.id}`, { approvalStatus: 'Approved' });
    await waitFor(async () => approvals.get(newAgent) ?? [], (told) => told.length > 1, 'the approval change');
    expect(approvals.get(newAgent)).toEqual(['Pending', 'Approved']);
    expect(approved.json<AdminAgentDto>().approvalStatus).toBe('Approved');
    const run = (await call(developer, 'POST', '/api/executions', { taskId: task.id, agentId: pending.id })).json<ExecutionDto>();
    expect((await waitForFinished(run.id)).status).toBe('Completed');

    const audit = (await call(admin, 'GET', '/api/audit-logs?action=AGENT_APPROVE')).json<PaginatedAuditLogs>();
    expect(audit.items[0]).toMatchObject({ username: 'admin', entityType: 'Agent', entityId: String(pending.id) });
  });

  it('disconnects a rejected agent and refuses it afterwards', async () => {
    const socket = await connectAgent('Robot-Bad');
    const agent = await agentByName('Robot-Bad');
    const disconnected = new Promise<void>((resolve) => socket.once('disconnect', () => resolve()));
    await call(admin, 'PUT', `/api/admin/agents/${agent.id}`, { approvalStatus: 'Rejected' });
    await disconnected;
    await expect(connectAgent('Robot-Bad')).rejects.toThrow('This agent was rejected by an administrator');
  });

  it('manages agent groups and runs group schedules on a member', async () => {
    await connectAgent('Robot-A');
    await connectAgent('Robot-B');
    const b = await agentByName('Robot-B');

    const created = await call(admin, 'POST', '/api/agent-groups', { name: 'Finance robots', description: 'Month end', agentIds: [b.id] });
    expect(created.statusCode).toBe(201);
    const group = created.json<AgentGroupDto>();
    expect(group.agents).toEqual([{ id: b.id, name: 'Robot-B' }]);
    expect((await call(admin, 'POST', '/api/agent-groups', { name: 'Finance robots' })).statusCode).toBe(409);
    expect((await call(developer, 'POST', '/api/agent-groups', { name: 'Other' })).statusCode).toBe(403);
    expect((await call(developer, 'GET', '/api/agent-groups')).json<AgentGroupDto[]>()).toHaveLength(1);
    expect((await agentByName('Robot-B')).groups).toEqual([{ id: group.id, name: 'Finance robots' }]);

    const task = await createSavedTask('Month end');
    const both = await call(developer, 'POST', '/api/schedules', { name: 'x', taskId: task.id, cronExpression: '0 3 * * *', agentId: b.id, agentGroupId: group.id });
    expect(both.statusCode).toBe(400);
    const schedule = (
      await call(developer, 'POST', '/api/schedules', { name: 'Month end', taskId: task.id, cronExpression: '0 3 1 * *', agentGroupId: group.id })
    ).json<ScheduleDto>();
    expect(schedule).toMatchObject({ agentGroupId: group.id, agentGroupName: 'Finance robots', agentId: null });

    await call(developer, 'POST', `/api/schedules/${schedule.id}/run`);
    const ran = await waitFor(
      async () => (await call(developer, 'GET', '/api/schedules')).json<ScheduleDto[]>().find((entry) => entry.id === schedule.id),
      (value) => value?.lastStatus != null,
      'the schedule to run',
    );
    expect(ran?.lastMessage).toBe('Run by hand on Robot-B'); // Robot-A comes first by name but is not in the group

    expect((await call(admin, 'DELETE', `/api/agent-groups/${group.id}`)).statusCode).toBe(409);
    await call(developer, 'DELETE', `/api/schedules/${schedule.id}`);
    const renamed = await call(admin, 'PUT', `/api/agent-groups/${group.id}`, { name: 'Finance', agentIds: [] });
    expect(renamed.json<AgentGroupDto>()).toMatchObject({ name: 'Finance', agents: [] });
    expect((await call(admin, 'DELETE', `/api/agent-groups/${group.id}`)).statusCode).toBe(204);
  });
});

describe('audit log, roles and health', () => {
  it('filters the audit log and lists its facets', async () => {
    await call(admin, 'PUT', '/api/settings', { values: { 'executions.retentionDays': 60 } });
    const logins = (await call(admin, 'GET', '/api/audit-logs?action=LOGIN_SUCCESS')).json<PaginatedAuditLogs>();
    expect(logins.total).toBe(2);
    expect(logins.items.map((entry) => entry.username).sort()).toEqual(['admin', 'developer']);

    const page = (await call(admin, 'GET', '/api/audit-logs?pageSize=1&page=2')).json<PaginatedAuditLogs>();
    expect(page).toMatchObject({ total: 3, page: 2, pageSize: 1 });
    expect((await call(admin, 'GET', '/api/audit-logs?search=retentionDays')).json<PaginatedAuditLogs>().total).toBe(1);
    const facets = (await call(admin, 'GET', '/api/audit-logs/facets')).json<{ actions: string[]; entityTypes: string[] }>();
    expect(facets.actions).toEqual(['LOGIN_SUCCESS', 'SETTINGS_UPDATE']);
    expect((await call(developer, 'GET', '/api/audit-logs')).statusCode).toBe(403);
  });

  it('lists roles with user counts and edits their description', async () => {
    const roles = (await call(admin, 'GET', '/api/roles')).json<RoleDto[]>();
    expect(roles.map((role) => [role.name, role.userCount])).toEqual([
      ['Admin', 1],
      ['Developer', 1],
      ['Runner', 1],
      ['User', 1],
    ]);
    const runner = roles.find((role) => role.name === 'Runner')!;
    const updated = await call(admin, 'PUT', `/api/roles/${runner.id}`, { description: 'Starts approved robots' });
    expect(updated.json<RoleDto>().description).toBe('Starts approved robots');
    expect((await call(developer, 'PUT', `/api/roles/${runner.id}`, { description: 'x' })).statusCode).toBe(403);
  });

  it('reports database, scheduler and process health to admins', async () => {
    const response = await call(admin, 'GET', '/api/system/health/details');
    expect(response.statusCode).toBe(200);
    const health = response.json<SystemHealth>();
    expect(health.database.status).toMatch(/ok|degraded/);
    expect(health).not.toHaveProperty('redis');
    expect(health.scheduler).toMatchObject({ status: expect.stringMatching(/ok|disabled/), activeSchedules: expect.any(Number) });
    expect(health.process.pid).toBe(process.pid);
    expect(health.process.memory.rssBytes).toBeGreaterThan(0);
    expect(health.realtime.connectedAgents).toBeGreaterThanOrEqual(0);
    expect((await call(developer, 'GET', '/api/system/health/details')).statusCode).toBe(403);
    // The public probe stays minimal.
    expect((await app.inject({ method: 'GET', url: '/api/system/health' })).json()).not.toHaveProperty('database');
  });
});
