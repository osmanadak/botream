import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { PERMISSIONS, type HumanTaskDto, type RoleDto, type UserDto } from '@task1/shared';
import { AccessService, permissionsOf } from '../../server/src/services/access-service.js';
import { bearer, createTestApp, login, refresh, resetData, setUserRoles } from './setup/helpers.js';

let app: FastifyInstance;
let adminToken: string;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  adminToken = (await login(app, 'admin')).body.accessToken;
});

function call(token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

const asAdmin = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) => call(adminToken, method, url, payload);

async function roleByName(name: string): Promise<RoleDto> {
  return (await asAdmin('GET', '/api/roles')).json<RoleDto[]>().find((role) => role.name === name)!;
}

async function userId(username: string): Promise<number> {
  return (await app.prisma.user.findUniqueOrThrow({ where: { username } })).id;
}

describe('roles', () => {
  it('lists the default roles with their permissions, Admin first with every permission', async () => {
    const roles = (await asAdmin('GET', '/api/roles')).json<RoleDto[]>();
    expect(roles.map((role) => role.name)).toEqual(['Admin', 'Developer', 'Runner', 'User']);
    expect(roles[0]).toMatchObject({ isSystem: true, permissions: [...PERMISSIONS], userCount: 1, directoryGroups: [] });
    expect(roles.find((role) => role.name === 'Runner')!.permissions).toEqual(['tasks.run']);
    expect(roles.find((role) => role.name === 'User')!.permissions).toEqual([]);
    expect(roles.find((role) => role.name === 'Developer')!.permissions).toEqual([
      'tasks.edit',
      'tasks.debug',
      'tasks.run',
      'executions.viewAll',
      'schedules.manage',
      'triggers.manage',
      'queues.manage',
      'globals.manage',
      'vaults.readAll',
    ]);
  });

  it('creates, changes and deletes a role, audited', async () => {
    const created = await asAdmin('POST', '/api/roles', { name: 'Auditor', description: 'Reads the audit log', permissions: ['audit.view', 'audit.view', 'system.view'], directoryGroups: ['Botream Auditors'] });
    expect(created.statusCode).toBe(201);
    const role = created.json<RoleDto>();
    expect(role).toMatchObject({ name: 'Auditor', description: 'Reads the audit log', permissions: ['audit.view', 'system.view'], directoryGroups: ['Botream Auditors'], isSystem: false, userCount: 0 });

    // Names are unique ignoring case, 1–50 characters; unknown permissions are refused.
    expect((await asAdmin('POST', '/api/roles', { name: 'auditor', permissions: [] })).statusCode).toBe(409);
    expect((await asAdmin('POST', '/api/roles', { name: '', permissions: [] })).statusCode).toBe(400);
    expect((await asAdmin('POST', '/api/roles', { name: 'x'.repeat(51), permissions: [] })).statusCode).toBe(400);
    expect((await asAdmin('POST', '/api/roles', { name: 'Other', permissions: ['everything'] })).statusCode).toBe(400);

    const renamed = await asAdmin('PUT', `/api/roles/${role.id}`, { name: 'Denetçi', permissions: ['audit.view'] });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json<RoleDto>()).toMatchObject({ name: 'Denetçi', permissions: ['audit.view'], description: 'Reads the audit log', directoryGroups: ['Botream Auditors'] });
    expect((await asAdmin('PUT', `/api/roles/${role.id}`, { name: 'developer' })).statusCode).toBe(409);

    expect((await asAdmin('DELETE', `/api/roles/${role.id}`)).statusCode).toBe(204);
    expect((await asAdmin('GET', '/api/roles')).json<RoleDto[]>()).toHaveLength(4);
    const actions = (await app.prisma.auditLog.findMany({ where: { entityType: 'Role' }, orderBy: { id: 'asc' } })).map((entry) => entry.action);
    expect(actions).toEqual(['ROLE_CREATE', 'ROLE_UPDATE', 'ROLE_DELETE']);
  });

  it('keeps the Admin role whole: no rename, no permission change, no delete', async () => {
    const admin = await roleByName('Admin');
    expect((await asAdmin('PUT', `/api/roles/${admin.id}`, { name: 'Root' })).statusCode).toBe(400);
    const changed = await asAdmin('PUT', `/api/roles/${admin.id}`, { name: 'Admin', description: 'Everything', permissions: ['audit.view'], directoryGroups: ['Botream Admins'] });
    expect(changed.statusCode).toBe(200);
    expect(changed.json<RoleDto>()).toMatchObject({ description: 'Everything', permissions: [...PERMISSIONS], directoryGroups: ['Botream Admins'] });
    const refused = await asAdmin('DELETE', `/api/roles/${admin.id}`);
    expect(refused.statusCode).toBe(409);
  });

  it('refuses to delete a role users still have, saying how many', async () => {
    const runner = await roleByName('Runner');
    const refused = await asAdmin('DELETE', `/api/roles/${runner.id}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json<{ message: string }>().message).toContain('1 user has the Runner role');
    // A deactivated user still has it.
    await asAdmin('DELETE', `/api/users/${await userId('runner')}`);
    expect((await asAdmin('DELETE', `/api/roles/${runner.id}`)).statusCode).toBe(409);
  });

  it('is managed only with users.manage; role names are for everyone', async () => {
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await call(developer, 'GET', '/api/roles')).statusCode).toBe(403);
    expect((await call(developer, 'POST', '/api/roles', { name: 'Mine', permissions: ['users.manage'] })).statusCode).toBe(403);
    const user = (await login(app, 'user')).body.accessToken;
    expect((await call(user, 'GET', '/api/roles/names')).json<string[]>()).toEqual(['Admin', 'Developer', 'Runner', 'User']);
  });
});

describe('users with several roles', () => {
  it('may do what any of their roles allows, and the change applies without signing in again', async () => {
    const auditor = (await asAdmin('POST', '/api/roles', { name: 'Auditor', permissions: ['audit.view'] })).json<RoleDto>();
    const runner = await login(app, 'runner');
    const token = runner.body.accessToken;
    expect(runner.body.user).toMatchObject({ roles: ['Runner'], role: 'Runner', permissions: ['tasks.run'] });
    expect((await call(token, 'GET', '/api/audit-logs')).statusCode).toBe(403);

    const updated = await asAdmin('PUT', `/api/users/${await userId('runner')}`, { roles: ['Runner', 'Auditor'] });
    expect(updated.json<UserDto>()).toMatchObject({ roles: ['Auditor', 'Runner'], role: 'Auditor', permissions: ['tasks.run', 'audit.view'] });
    // Same access token: the new role counts at once, and the session was not ended.
    expect((await call(token, 'GET', '/api/audit-logs')).statusCode).toBe(200);
    expect((await call(token, 'GET', '/api/executions')).statusCode).toBe(200);
    expect((await call(token, 'GET', '/api/auth/me')).json<UserDto>().permissions).toEqual(['tasks.run', 'audit.view']);

    // Changing the role itself applies at once too.
    await asAdmin('PUT', `/api/roles/${auditor.id}`, { permissions: ['system.view'] });
    expect((await call(token, 'GET', '/api/audit-logs')).statusCode).toBe(403);
    expect((await call(token, 'GET', '/api/system/health/details')).statusCode).toBe(200);
    expect((await refresh(app, runner.refreshToken!)).statusCode).toBe(200);
  });

  it('accepts the older single role field and reads several roles', async () => {
    const created = await asAdmin('POST', '/api/users', { username: 'old.client', email: 'old@test.local', password: 'Secret123', role: 'Runner' });
    expect(created.statusCode).toBe(201);
    expect(created.json<UserDto>()).toMatchObject({ roles: ['Runner'], role: 'Runner' });
    const several = await asAdmin('POST', '/api/users', { username: 'new.client', email: 'new@test.local', password: 'Secret123', roles: ['Runner', 'Developer', 'runner'] });
    expect(several.json<UserDto>().roles).toEqual(['Developer', 'Runner']);
    expect((await asAdmin('PUT', `/api/users/${created.json<UserDto>().id}`, { role: 'Developer' })).json<UserDto>().roles).toEqual(['Developer']);
    // Every user keeps at least one role; unknown roles are refused.
    expect((await asAdmin('POST', '/api/users', { username: 'none', email: 'none@test.local', password: 'Secret123', roles: [] })).statusCode).toBe(400);
    expect((await asAdmin('POST', '/api/users', { username: 'none', email: 'none@test.local', password: 'Secret123' })).statusCode).toBe(400);
    expect((await asAdmin('PUT', `/api/users/${created.json<UserDto>().id}`, { roles: [] })).statusCode).toBe(400);
    expect((await asAdmin('PUT', `/api/users/${created.json<UserDto>().id}`, { roles: ['Ghost'] })).statusCode).toBe(400);
  });

  it('keeps at least one active user with the Admin role, and no one removes it from themselves', async () => {
    const self = await userId('admin');
    // Adding roles to oneself is fine; dropping Admin is not.
    expect((await asAdmin('PUT', `/api/users/${self}`, { roles: ['Admin', 'Developer'] })).statusCode).toBe(200);
    expect((await asAdmin('PUT', `/api/users/${self}`, { roles: ['Developer'] })).statusCode).toBe(400);

    // Another admin may lose the role while one remains.
    const second = (await asAdmin('POST', '/api/users', { username: 'second', email: 'second@test.local', password: 'Secret123', roles: ['Developer', 'Admin'] })).json<UserDto>();
    expect((await asAdmin('PUT', `/api/users/${second.id}`, { roles: ['Developer'] })).statusCode).toBe(200);

    // A user manager without the Admin role does not touch Admin accounts or the role at all.
    await asAdmin('POST', '/api/roles', { name: 'User managers', permissions: ['users.manage'] });
    await setUserRoles(app, 'developer', ['Developer', 'User managers']);
    const manager = (await login(app, 'developer')).body.accessToken;
    const refused = await call(manager, 'PUT', `/api/users/${self}`, { roles: ['Developer'] });
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ message: string }>().message).toBe('Only members of the Admin role can change Admin accounts');
    expect((await call(manager, 'DELETE', `/api/users/${self}`)).statusCode).toBe(403);
    expect((await call(manager, 'PUT', `/api/users/${second.id}`, { roles: ['Admin'] })).statusCode).toBe(403);

    // Another Admin may take the role from the first once there are two.
    await asAdmin('PUT', `/api/users/${second.id}`, { roles: ['Admin'] });
    const secondToken = (await login(app, 'second', 'Secret123')).body.accessToken;
    expect((await call(secondToken, 'PUT', `/api/users/${self}`, { roles: ['Developer'] })).statusCode).toBe(200);
    // Now the second is the last active Admin: they cannot drop it themselves.
    expect((await call(secondToken, 'PUT', `/api/users/${second.id}`, { roles: ['Developer'] })).statusCode).toBe(400);
  });

  it('sees human tasks assigned to any of their roles', async () => {
    await asAdmin('POST', '/api/roles', { name: 'Approvers', permissions: [] });
    await app.prisma.humanTask.create({
      data: { title: 'Approve invoice', fieldsJson: '[]', valuesJson: '{}', outcomesJson: '["Done"]', assigneesJson: JSON.stringify(['approvers']), taskName: 'Invoices' },
    });
    const runner = (await login(app, 'runner')).body.accessToken;
    expect((await call(runner, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>()).toEqual([]);
    await asAdmin('PUT', `/api/users/${await userId('runner')}`, { roles: ['Runner', 'Approvers'] });
    expect((await call(runner, 'GET', '/api/human-tasks')).json<HumanTaskDto[]>().map((task) => task.title)).toEqual(['Approve invoice']);
  });

  it('counts the active users who have a permission', async () => {
    const access = new AccessService(app.prisma);
    expect(await access.countActiveUsersWith('users.manage')).toBe(1);
    expect(await access.countActiveUsersWith('tasks.run')).toBe(3);
    expect(await access.countActiveUsersWith('tasks.edit')).toBe(2);
    await asAdmin('DELETE', `/api/users/${await userId('runner')}`);
    expect(await access.countActiveUsersWith('tasks.run')).toBe(2);
    expect(permissionsOf([{ isSystem: false, permissionsJson: '["tasks.run","nonsense"]' }, { isSystem: false, permissionsJson: 'not json' }])).toEqual(['tasks.run']);
  });
});
