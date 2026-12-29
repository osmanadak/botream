import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  CREDENTIAL_EVENTS,
  type CredentialDto,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type RoleDto,
  type TaskDetailDto,
  type VaultDto,
} from '@botream/shared';
import { SecretBox } from '../../server/src/utils/secret-box.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let baseUrl: string;
const tokens: Record<string, string> = {};
const sockets: Socket[] = [];
const PASSWORD = 'S3cret-Pa$$word$!';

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

function call(as: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(tokens[as]!), ...(payload ? { payload } : {}) });
}

async function createVaultWithCredential(): Promise<{ vault: VaultDto; credential: CredentialDto }> {
  const vault = (await call('admin', 'POST', '/api/vaults', { name: 'Production', description: 'ERP accounts' })).json<VaultDto>();
  const response = await call('admin', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'ERP Bot', username: 'erp.bot', password: PASSWORD });
  expect(response.statusCode).toBe(201);
  return { vault, credential: response.json<CredentialDto>() };
}

async function roleId(name: string): Promise<number> {
  const roles = (await call('admin', 'GET', '/api/roles')).json<RoleDto[]>();
  return roles.find((role) => role.name === name)!.id;
}

describe('vaults and credentials', () => {
  it('stores passwords encrypted and never returns them', async () => {
    const { vault, credential } = await createVaultWithCredential();
    expect(credential).toMatchObject({ name: 'ERP Bot', username: 'erp.bot', vaultId: vault.id });
    expect(JSON.stringify(credential)).not.toContain(PASSWORD);

    const stored = await app.prisma.credential.findUniqueOrThrow({ where: { id: credential.id } });
    expect(stored.passwordEncrypted).toMatch(/^v1:/);
    expect(stored.passwordEncrypted).not.toContain(PASSWORD);

    const listed = await call('admin', 'GET', `/api/vaults/${vault.id}/credentials`);
    expect(listed.body).not.toContain(PASSWORD);
    const audit = await app.prisma.auditLog.findMany({ where: { action: 'CREDENTIAL_CREATE' } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.details).not.toContain(PASSWORD);
  });

  it('keeps the password when an update omits it and re-encrypts a new one', async () => {
    const { credential } = await createVaultWithCredential();
    const before = (await app.prisma.credential.findUniqueOrThrow({ where: { id: credential.id } })).passwordEncrypted;
    await call('admin', 'PUT', `/api/credentials/${credential.id}`, { description: 'Used by the invoice robot' });
    expect((await app.prisma.credential.findUniqueOrThrow({ where: { id: credential.id } })).passwordEncrypted).toBe(before);
    await call('admin', 'PUT', `/api/credentials/${credential.id}`, { password: 'new-one' });
    expect((await app.prisma.credential.findUniqueOrThrow({ where: { id: credential.id } })).passwordEncrypted).not.toBe(before);
  });

  it('lets developers use every vault, runners the granted ones, and only admins change credentials', async () => {
    const { vault } = await createVaultWithCredential();
    // Developers see every vault without a grant, but cannot change anything in it.
    const visible = (await call('developer', 'GET', '/api/vaults')).json<VaultDto[]>();
    expect(visible).toMatchObject([{ name: 'Production', access: { canRead: true, canWrite: false }, credentialCount: 1 }]);
    expect((await call('developer', 'GET', `/api/vaults/${vault.id}/credentials`)).statusCode).toBe(200);
    expect((await call('developer', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'Other', password: 'x' })).statusCode).toBe(403);
    // Not even with a grant that claims write access.
    const developer = await app.prisma.user.findUniqueOrThrow({ where: { username: 'developer' } });
    await call('admin', 'PUT', `/api/vaults/${vault.id}/permissions`, { permissions: [{ userId: developer.id, canRead: true, canWrite: true }] });
    expect((await call('developer', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'Other', password: 'x' })).statusCode).toBe(403);

    // Runners get the vaults granted to them or their role.
    expect((await call('runner', 'GET', '/api/vaults')).json<VaultDto[]>()).toEqual([]);
    expect((await call('runner', 'GET', `/api/vaults/${vault.id}/credentials`)).statusCode).toBe(404);
    await call('admin', 'PUT', `/api/vaults/${vault.id}/permissions`, { permissions: [{ roleId: await roleId('Runner'), canRead: true, canWrite: false }] });
    expect((await call('runner', 'GET', '/api/vaults')).json<VaultDto[]>()).toMatchObject([{ name: 'Production', access: { canRead: true, canWrite: false } }]);
    expect((await call('runner', 'GET', `/api/vaults/${vault.id}/credentials`)).statusCode).toBe(200);
    expect((await call('runner', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'Other', password: 'x' })).statusCode).toBe(403);
    // Managing vaults stays with admins.
    expect((await call('developer', 'POST', '/api/vaults', { name: 'Mine' })).statusCode).toBe(403);
  });

  it('grants a vault through any of the user\'s roles and lets vaults.manage change it', async () => {
    const { vault } = await createVaultWithCredential();
    const finance = (await call('admin', 'POST', '/api/roles', { name: 'Finance', permissions: [] })).json<RoleDto>();
    await call('admin', 'PUT', `/api/vaults/${vault.id}/permissions`, { permissions: [{ roleId: finance.id, canRead: true, canWrite: false }] });
    expect((await call('runner', 'GET', '/api/vaults')).json<VaultDto[]>()).toEqual([]);

    const runnerId = (await app.prisma.user.findUniqueOrThrow({ where: { username: 'runner' } })).id;
    expect((await call('admin', 'PUT', `/api/users/${runnerId}`, { roles: ['Runner', 'Finance'] })).statusCode).toBe(200);
    expect((await call('runner', 'GET', '/api/vaults')).json<VaultDto[]>()).toMatchObject([{ name: 'Production', access: { canRead: true, canWrite: false } }]);
    expect((await call('runner', 'GET', `/api/vaults/${vault.id}/credentials`)).statusCode).toBe(200);

    // A role with vaults.manage has full access everywhere.
    await call('admin', 'PUT', `/api/roles/${finance.id}`, { permissions: ['vaults.manage'] });
    expect((await call('runner', 'GET', '/api/vaults')).json<VaultDto[]>()).toMatchObject([{ name: 'Production', access: { canRead: true, canWrite: true } }]);
    expect((await call('runner', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'Other', password: 'x' })).statusCode).toBe(201);

    // Deleting the role takes its grants with it, once nobody has it.
    expect((await call('admin', 'DELETE', `/api/roles/${finance.id}`)).statusCode).toBe(409);
    await call('admin', 'PUT', `/api/users/${runnerId}`, { roles: ['Runner'] });
    expect((await call('admin', 'DELETE', `/api/roles/${finance.id}`)).statusCode).toBe(204);
    expect(await app.prisma.vaultPermission.count({ where: { vaultId: vault.id } })).toBe(0);
  });

  it('rejects duplicate names and ambiguous grants', async () => {
    const { vault } = await createVaultWithCredential();
    expect((await call('admin', 'POST', '/api/vaults', { name: 'Production' })).statusCode).toBe(409);
    expect((await call('admin', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'ERP Bot', password: 'x' })).statusCode).toBe(409);
    const both = await call('admin', 'PUT', `/api/vaults/${vault.id}/permissions`, { permissions: [{ roleId: 1, userId: 1, canRead: true, canWrite: false }] });
    expect(both.statusCode).toBe(400);
  });

  it('gives the secret only to the agent running an execution of a user with access', async () => {
    const { vault } = await createVaultWithCredential();
    const created = (await call('developer', 'POST', '/api/tasks', { name: 'Uses credential' })).json<TaskDetailDto>();
    await call('developer', 'POST', `/api/tasks/${created.id}/versions`, {
      baseVersionNumber: null,
      commands: [{ id: 'a', type: 'set', params: { name: 'erp', type: 'credential', vault: 'Production', credential: 'ERP Bot' } }],
    });

    let executionId = '';
    const agent = await connectAgent('Robot', (socket, payload) => {
      executionId = payload.executionId;
      void socket.emitWithAck(AGENT_EVENTS.status, { executionId, status: 'Running' }).catch(() => undefined);
    });
    const intruder = await connectAgent('Other', () => undefined);
    const execution = (await call('developer', 'POST', '/api/executions', { taskId: created.id, agentId: await agentIdOf('Robot') })).json<ExecutionDto>();
    await waitFor(async () => (await call('developer', 'GET', `/api/executions/${execution.id}`)).json<ExecutionDto>().status === 'Running');

    const request = { executionId, vault: 'Production', credential: 'ERP Bot' };
    // A developer's task may use any vault; another agent, or a missing credential, gets nothing.
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toEqual({ ok: true, username: 'erp.bot', password: PASSWORD });
    expect(await intruder.emitWithAck(CREDENTIAL_EVENTS.get, request)).toMatchObject({ ok: false });
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, { ...request, credential: 'Missing' })).toMatchObject({ ok: false });
    // A runner's task needs a grant on the vault.
    const developerId = (await app.prisma.user.findUniqueOrThrow({ where: { username: 'developer' } })).id;
    expect((await call('admin', 'PUT', `/api/users/${developerId}`, { roles: ['Runner'] })).statusCode).toBe(200);
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toMatchObject({ ok: false, reason: expect.stringContaining('no access') });
    await call('admin', 'PUT', `/api/vaults/${vault.id}/permissions`, { permissions: [{ roleId: await roleId('Runner'), canRead: true, canWrite: false }] });
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toEqual({ ok: true, username: 'erp.bot', password: PASSWORD });
    expect(vault.id).toBeGreaterThan(0);

    const audit = await app.prisma.auditLog.findMany({ where: { action: { in: ['CREDENTIAL_ACCESS', 'CREDENTIAL_ACCESS_DENIED'] } }, orderBy: { id: 'asc' } });
    expect(audit.map((entry) => entry.action)).toEqual(['CREDENTIAL_ACCESS', 'CREDENTIAL_ACCESS_DENIED', 'CREDENTIAL_ACCESS_DENIED', 'CREDENTIAL_ACCESS_DENIED', 'CREDENTIAL_ACCESS']);
    for (const entry of audit) expect(entry.details).not.toContain(PASSWORD);
  });
});

describe('SecretBox', () => {
  it('round-trips, uses a fresh IV each time and detects tampering', () => {
    const box = new SecretBox(Buffer.alloc(32, 1).toString('base64'));
    const first = box.encrypt('hello');
    expect(box.encrypt('hello')).not.toBe(first);
    expect(box.decrypt(first)).toBe('hello');
    const parts = first.split(':');
    const tampered = [...parts.slice(0, 3), Buffer.from('HELLO').toString('base64url')].join(':');
    expect(() => box.decrypt(tampered)).toThrow();
    expect(() => new SecretBox(Buffer.alloc(32, 2).toString('base64')).decrypt(first)).toThrow();
  });
});

function connectAgent(name: string, onExecute: (socket: Socket, payload: ExecuteTaskPayload) => void): Promise<Socket> {
  const socket = io(`${baseUrl}${AGENT_NAMESPACE}`, {
    auth: { token: TEST_AGENT_TOKEN, machineKey: `machine-key-of-${name}`.padEnd(24, '0'), name },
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

async function agentIdOf(name: string): Promise<number> {
  return (await app.prisma.agent.findUniqueOrThrow({ where: { name } })).id;
}

async function waitFor(condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Condition not met');
}
