import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { RoleDto, UserDto } from '@botream/shared';
import { LoginThrottle } from '../../server/src/services/login-throttle.js';
import { CONTENT_SECURITY_POLICY } from '../../server/src/plugins/security-headers.js';
import { SecretBox } from '../../server/src/utils/secret-box.js';
import { bearer, createTestApp, login, resetData, setUserRoles, TEST_PASSWORD } from './setup/helpers.js';

let app: FastifyInstance;
let adminToken: string;

beforeAll(async () => {
  app = await createTestApp({ realtime: false, scheduler: false });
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

/** "developer" becomes a user manager / settings manager without the Admin role. */
async function managerToken(permissions: string[]): Promise<string> {
  const role = await call(adminToken, 'POST', '/api/roles', { name: 'Managers', permissions });
  expect(role.statusCode, role.body).toBe(201);
  await setUserRoles(app, 'developer', ['Managers']);
  return (await login(app, 'developer')).body.accessToken;
}

describe('authentication of API routes', () => {
  it('protects routes however the path is spelled', async () => {
    for (const url of ['/api/roles/names', '/%61pi/roles/names', '/a%70i/roles/names', '/api/%72oles/names', '/api/users', '/%61pi/users']) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(401);
    }
    expect((await app.inject({ method: 'GET', url: '/%61pi/roles/names', headers: bearer(adminToken) })).statusCode).toBe(200);
  });

  it('sends security headers', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/system/health' });
    expect(response.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(response.headers['x-frame-options']).toBe('DENY');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['referrer-policy']).toBe('same-origin');
    // HSTS only over HTTPS.
    expect(response.headers['strict-transport-security']).toBeUndefined();
  });
});

describe('Admin accounts and the Admin role', () => {
  it('cannot be reached with Manage users alone', async () => {
    const token = await managerToken(['users.manage']);
    const users = (await call(token, 'GET', '/api/users?pageSize=100')).json<{ items: UserDto[] }>().items;
    const admin = users.find((user) => user.username === 'admin')!;
    const runner = users.find((user) => user.username === 'runner')!;

    // Giving the role, to oneself or anyone.
    const me = users.find((user) => user.username === 'developer')!;
    expect((await call(token, 'PUT', `/api/users/${me.id}`, { roles: ['Managers', 'Admin'] })).statusCode).toBe(403);
    expect((await call(token, 'PUT', `/api/users/${runner.id}`, { roles: ['Admin'] })).statusCode).toBe(403);
    expect((await call(token, 'POST', '/api/users', { username: 'mallory', email: 'm@test.local', password: TEST_PASSWORD, roles: ['Admin'] })).statusCode).toBe(403);
    // Taking over an Admin account.
    expect((await call(token, 'PUT', `/api/users/${admin.id}`, { password: 'New-Passw0rd!' })).statusCode).toBe(403);
    expect((await call(token, 'DELETE', `/api/users/${admin.id}`)).statusCode).toBe(403);
    // The role itself (its directory groups would make directory accounts Admins).
    const adminRole = (await call(adminToken, 'GET', '/api/roles')).json<RoleDto[]>().find((role) => role.name === 'Admin')!;
    expect((await call(token, 'PUT', `/api/roles/${adminRole.id}`, { directoryGroups: ['Everyone'] })).statusCode).toBe(403);

    // Other accounts stay theirs to manage.
    expect((await call(token, 'PUT', `/api/users/${runner.id}`, { firstName: 'Rita' })).statusCode).toBe(200);
    // An Admin may do all of it.
    expect((await call(adminToken, 'PUT', `/api/users/${runner.id}`, { roles: ['Admin'] })).statusCode).toBe(200);
  });
});

describe('settings with stored secrets', () => {
  it('need the secret again when the server it is sent to changes', async () => {
    const token = await managerToken(['settings.manage']);
    const save = (values: object, as = token) => call(as, 'PUT', '/api/settings', { values });
    expect((await save({ 'smtp.host': 'smtp.company.com', 'smtp.username': 'robot', 'smtp.password': 'Smtp-Secret-1', 'ai.baseUrl': 'https://ai.company.com/v1', 'ai.apiKey': 'Ai-Key-1' })).statusCode).toBe(200);

    const moved = await save({ 'smtp.host': 'evil.example.com' });
    expect(moved.statusCode).toBe(400);
    expect(moved.json().message).toBe('Enter the SMTP password again when changing the mail server or the user name');
    expect((await save({ 'smtp.username': 'someone' })).statusCode).toBe(400);
    expect((await save({ 'ai.baseUrl': 'https://evil.example.com' })).json().message).toBe('Enter the API key again when changing the AI address');
    // With the secret, or sending the same value again, it is fine.
    expect((await save({ 'smtp.host': 'smtp2.company.com', 'smtp.password': 'Smtp-Secret-2' })).statusCode).toBe(200);
    expect((await save({ 'ai.baseUrl': 'https://ai.company.com/v1', 'ai.model': 'other' })).statusCode).toBe(200);
  });

  it('keep the directory settings to Admins', async () => {
    const token = await managerToken(['settings.manage']);
    const response = await call(token, 'PUT', '/api/settings', { values: { 'ldap.url': 'ldap://evil.example.com' } });
    expect(response.statusCode).toBe(403);
    expect((await call(adminToken, 'PUT', '/api/settings', { values: { 'ldap.url': 'ldap://dc.company.com' } })).statusCode).toBe(200);
    // Other settings are still the manager's.
    expect((await call(token, 'PUT', '/api/settings', { values: { 'executions.retentionDays': 60 } })).statusCode).toBe(200);
  });

  it('ask approval for new agents by default', async () => {
    // resetData turns approval off for the other tests: without the stored value the default applies.
    await app.prisma.systemSetting.deleteMany({ where: { settingKey: 'agents.requireApproval' } });
    const settings = (await call(adminToken, 'GET', '/api/settings')).json<{ key: string; value: unknown }[]>();
    expect(settings.find((setting) => setting.key === 'agents.requireApproval')?.value).toBe(true);
  });
});

describe('agent installer uploads', () => {
  it('are for Admins only', async () => {
    const token = await managerToken(['agents.manage']);
    const response = await app.inject({
      method: 'PUT',
      url: '/api/admin/agents/installer?fileName=Botream-Agent-9.9.9.msi',
      headers: { ...bearer(token), 'content-type': 'application/octet-stream' },
      payload: Buffer.from('not an msi'),
    });
    expect(response.statusCode).toBe(403);
  });
});

describe('sign-in throttling', () => {
  it('makes a name wait after repeated failures, whoever tries', async () => {
    for (let attempt = 0; attempt < 5; attempt++) expect((await login(app, 'runner', 'wrong')).status).toBe(401);
    const blocked = await login(app, 'runner', 'wrong');
    expect(blocked.status).toBe(401); // the failure that starts the wait
    // Now even the right password waits, and an unknown name behaves the same.
    const waiting = await login(app, 'runner');
    expect(waiting.status).toBe(429);
    expect((waiting.body as unknown as { message: string }).message).toBe('Too many failed sign-ins. Try again in a minute.');
    for (let attempt = 0; attempt < 6; attempt++) await login(app, 'nobody-here', 'wrong');
    expect((await login(app, 'nobody-here', 'wrong')).status).toBe(429);
    // Other names are not affected.
    expect((await login(app, 'user')).status).toBe(200);
  });

  it('doubles the wait up to a limit and forgets after a success', () => {
    let now = 0;
    const throttle = new LoginThrottle({ freeFailures: 2, baseDelayMs: 1000, maxDelayMs: 4000, now: () => now });
    throttle.fail('Ada');
    throttle.fail('ada');
    expect(throttle.waitMs('ADA')).toBe(0);
    throttle.fail('COMPANY\\ada');
    expect(throttle.waitMs('ada')).toBe(1000);
    throttle.fail('ada@company.com');
    expect(throttle.waitMs('ada')).toBe(2000);
    throttle.fail('ada');
    throttle.fail('ada');
    expect(throttle.waitMs('ada')).toBe(4000);
    now += 4001;
    expect(throttle.waitMs('ada')).toBe(0);
    throttle.fail('bob');
    throttle.succeed('bob');
    expect(throttle.waitMs('bob')).toBe(0);
  });
});

describe('the refresh cookie', () => {
  it('is Secure on HTTPS requests', async () => {
    const plain = await login(app, 'user');
    expect(plain.response.cookies[0]?.secure).toBeFalsy();
    const https = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'user', password: TEST_PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
    // Without TRUST_PROXY the forwarded protocol is ignored.
    expect(https.cookies[0]?.secure).toBeFalsy();

    const proxied = await createTestApp({ realtime: false, scheduler: false }, { TRUST_PROXY: 'true' });
    try {
      const response = await proxied.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'user', password: TEST_PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
      expect(response.statusCode).toBe(200);
      expect(response.cookies[0]?.secure).toBe(true);
      expect(response.headers['strict-transport-security']).toBe('max-age=15552000');
    } finally {
      await proxied.close();
    }
  });
});

describe('the secret box', () => {
  it('refuses a shortened authentication tag', () => {
    const box = new SecretBox(Buffer.alloc(32, 3).toString('base64'));
    const stored = box.encrypt('secret');
    expect(box.decrypt(stored)).toBe('secret');
    const [version, iv, tag, ciphertext] = stored.split(':');
    const short = Buffer.from(tag!, 'base64url').subarray(0, 4).toString('base64url');
    expect(() => box.decrypt([version, iv, short, ciphertext].join(':'))).toThrow('Unsupported secret format');
  });
});
