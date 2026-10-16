import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_NAMESPACE,
  canonicalLicenseJson,
  normalizeServerKey,
  SERVER_KEY_PATTERN,
  type AdminAgentDto,
  type LicenseCheckResult,
  type LicenseData,
  type LicenseInfoDto,
  type LicenseStatusDto,
  type LicenseUploadResult,
  type ScheduleDto,
  type TaskDetailDto,
} from '@task1/shared';
import { LICENSE_PUBLIC_KEY_PEM } from '../../server/src/licensing/license-public-key.js';
import { daysLeft, licenseStatusAt, trialLastDay, trialStatusAt } from '../../server/src/licensing/license-status.js';
import { loadLicensePublicKey, readLicenseFile } from '../../server/src/licensing/license-verifier.js';
import { currentServerKey, serverKeyFor } from '../../server/src/licensing/server-key.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData, setUserRoles, sleep } from './setup/helpers.js';

interface Vector {
  publicKeyPem: string;
  signed: { file: { format: number; license: LicenseData; signature: string }; canonical: string };
  canonicalCases: { name: string; license: LicenseData; canonical: string }[];
}
const vector = JSON.parse(readFileSync(new URL('../shared-tests/fixtures/license-vector.json', import.meta.url), 'utf8')) as Vector;
const sampleLicense = readFileSync(new URL('./fixtures/sample-license.lic', import.meta.url), 'utf8');

// A throwaway key pair: the tests sign their own licenses and the app trusts this public key.
const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const otherKeys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const PUBLIC_PEM = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

/** The key of the test server; licenses for other keys are refused. */
const SERVER_KEY = '7K3QD-M2XRA-9TV4N-HB8EW-C5GJP';
const OTHER_SERVER_KEY = 'HB8EW-C5GJP-7K3QD-M2XRA-9TV4N';

const START = new Date('2026-10-12T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
let now = START;

function signedLicense(overrides: Partial<LicenseData> = {}, privateKey: KeyObject = keys.privateKey): { text: string; license: LicenseData } {
  const license: LicenseData = {
    licenseId: randomUUID(),
    serverKey: SERVER_KEY,
    customer: 'Acme Robotics',
    issuedAt: '2026-10-01T08:00:00Z',
    expiresAt: '2027-10-01',
    administrators: 5,
    botCreators: 5,
    runners: 5,
    ...overrides,
  };
  const signature = sign('sha256', Buffer.from(canonicalLicenseJson(license), 'utf8'), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return { text: JSON.stringify({ format: 2, license, signature }, null, 2), license };
}

describe('license file format', () => {
  it('builds the canonical form exactly like the generator (shared vector)', () => {
    for (const testCase of vector.canonicalCases) expect(canonicalLicenseJson(testCase.license), testCase.name).toBe(testCase.canonical);
    expect(canonicalLicenseJson(vector.signed.file.license)).toBe(vector.signed.canonical);
  });

  it('verifies a file signed by the generator and refuses a changed one', () => {
    const key = loadLicensePublicKey(vector.publicKeyPem);
    const text = JSON.stringify(vector.signed.file);
    expect(readLicenseFile(text, key).license.customer).toBe('Müşteri "Ünal" A.Ş. \\ Test/Örnek');
    // With a byte order mark, as some editors save it.
    expect(readLicenseFile(`\uFEFF${text}`, key).license.runners).toBe(10);

    const tampered = structuredClone(vector.signed.file);
    tampered.license.runners = 11;
    expect(() => readLicenseFile(JSON.stringify(tampered), key)).toThrow(/signature is not valid/);
    const renamed = structuredClone(vector.signed.file);
    renamed.license.customer = 'Müşteri "Ünal" A.Ş.';
    expect(() => readLicenseFile(JSON.stringify(renamed), key)).toThrow(/signature is not valid/);
    expect(() => readLicenseFile(text, loadLicensePublicKey(PUBLIC_PEM))).toThrow(/signature is not valid/);
  });

  it('verifies the sample made by the License Generator command line with the built-in public key', () => {
    const file = readLicenseFile(sampleLicense, loadLicensePublicKey(LICENSE_PUBLIC_KEY_PEM));
    expect(file.license).toMatchObject({ customer: 'Botream sample (test fixture)', administrators: 1, botCreators: 1, runners: 1 });
  });

  it('derives a server key from the machine id and reads it back however it is typed', () => {
    const key = serverKeyFor('4c4c4544-0042-3510-8048-b4c04f4a4d32');
    expect(key).toMatch(SERVER_KEY_PATTERN);
    expect(serverKeyFor('4C4C4544-0042-3510-8048-B4C04F4A4D32 ')).toBe(key);
    expect(serverKeyFor('4c4c4544-0042-3510-8048-b4c04f4a4d33')).not.toBe(key);
    // This computer has one, and it stays the same.
    expect(currentServerKey()).toMatch(SERVER_KEY_PATTERN);
    expect(currentServerKey()).toBe(currentServerKey());

    expect(normalizeServerKey(key.toLowerCase().replace(/-/g, ''))).toBe(key);
    expect(normalizeServerKey(' 7k3qd m2xra 9tv4n hb8ew c5gjp ')).toBe(SERVER_KEY);
    expect(normalizeServerKey('7K3QD-M2XRA-9TV4N-HB8EW-C5GJO')).toBe('7K3QD-M2XRA-9TV4N-HB8EW-C5GJ0'); // O read as 0
    expect(normalizeServerKey('7K3QD-M2XRA-9TV4N-HB8EW')).toBeNull();
    expect(normalizeServerKey('7K3QD-M2XRA-9TV4N-HB8EW-C5GJU')).toBeNull();
  });

  it('counts days through the end of the last day (UTC)', () => {
    expect(daysLeft('2026-10-12', new Date('2026-10-12T23:59:59Z'))).toBe(0);
    expect(daysLeft('2026-10-12', new Date('2026-10-11T00:00:00Z'))).toBe(1);
    expect(daysLeft('2026-10-12', new Date('2026-10-13T00:00:00Z'))).toBe(-1);
    expect(licenseStatusAt('2026-10-12', new Date('2026-10-12T23:59:59Z'))).toBe('expiringSoon');
    expect(licenseStatusAt('2026-10-12', new Date('2026-10-13T00:00:00Z'))).toBe('expired');
    expect(licenseStatusAt('2026-11-11', new Date('2026-10-12T12:00:00Z'))).toBe('expiringSoon'); // 30 days left
    expect(licenseStatusAt('2026-11-12', new Date('2026-10-12T12:00:00Z'))).toBe('valid'); // 31 days left
    expect(trialLastDay(new Date('2026-10-12T22:00:00Z'))).toBe('2026-11-11');
    expect(trialStatusAt(new Date('2026-10-12T22:00:00Z'), new Date('2026-11-11T23:00:00Z'))).toBe('trial');
    expect(trialStatusAt(new Date('2026-10-12T22:00:00Z'), new Date('2026-11-12T00:00:00Z'))).toBe('trialExpired');
  });
});

describe('licensing on the server', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let admin: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    app = await createTestApp({ scheduler: false, licensePublicKey: PUBLIC_PEM, licenseClock: () => now, serverKey: SERVER_KEY });
    await app.listen({ host: '127.0.0.1', port: 0 });
    const address = app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('Server is not listening');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    now = START;
    await resetData(app);
    admin = (await login(app, 'admin')).body.accessToken;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.disconnect();
  });

  const call = (token: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
  const upload = (text: string, token = admin) => call(token, 'POST', '/api/license', { content: text });
  const info = async () => (await call(admin, 'GET', '/api/license')).json<LicenseInfoDto>();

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

  it('runs a 30-day trial without seat limits, then refuses runs', async () => {
    const runner = (await login(app, 'runner')).body.accessToken;
    const status = (await call(runner, 'GET', '/api/license/status')).json<LicenseStatusDto>();
    expect(status).toEqual({ status: 'trial', expiresAt: '2026-11-11', daysLeft: 30 });
    expect((await info()).trialStartedAt).toBe(START.toISOString());

    // Not counted during the trial.
    for (let index = 0; index < 3; index++) {
      expect((await call(admin, 'POST', '/api/users', { username: `admin${index}`, email: `admin${index}@test.local`, password: 'Passw0rd-Test', roles: ['Admin'] })).statusCode).toBe(201);
    }

    now = new Date(START.getTime() + 31 * DAY);
    expect((await call(runner, 'GET', '/api/license/status')).json<LicenseStatusDto>()).toMatchObject({ status: 'trialExpired', daysLeft: -1 });
    const refused = await call(runner, 'POST', '/api/executions', { taskId: 123456 });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({
      code: 'LICENSE_EXPIRED',
      message: 'The Botream trial expired on 2026-11-11. An administrator can upload a license under Administration → Licenses.',
    });
    // Signing in and editing keep working.
    expect((await login(app, 'developer')).status).toBe(200);
    expect((await call(admin, 'POST', '/api/tasks', { name: 'Still editable' })).statusCode).toBe(201);
  });

  it('is shown and changed only by members of the Admin role', async () => {
    const developer = (await login(app, 'developer')).body.accessToken;
    expect((await call(developer, 'GET', '/api/license')).statusCode).toBe(403);
    expect((await upload(signedLicense().text, developer)).statusCode).toBe(403);
    expect((await call(developer, 'POST', '/api/license/check', { content: signedLicense().text })).statusCode).toBe(403);

    // The permission to manage users is not enough: it is the Admin role.
    await app.prisma.role.create({ data: { name: 'User managers', permissionsJson: JSON.stringify(['users.manage']) } });
    await setUserRoles(app, 'developer', ['Developer', 'User managers']);
    expect((await call(developer, 'GET', '/api/license')).statusCode).toBe(403);
    expect((await call(developer, 'GET', '/api/license/status')).statusCode).toBe(200);
  });

  it('refuses files that are not valid licenses and installs a valid one', async () => {
    const bad = async (content: string) => {
      const response = await upload(content);
      expect(response.statusCode, response.body).toBe(400);
      return response.json<{ message: string }>().message;
    };
    expect(await bad('not json')).toMatch(/not JSON/);
    expect(await bad('{"hello":"world"}')).toMatch(/not a valid Botream license file/);
    expect(await bad(JSON.stringify({ ...JSON.parse(signedLicense().text), format: 3 }))).toMatch(/format 3/);
    const tampered = JSON.parse(signedLicense().text) as { license: LicenseData };
    tampered.license.botCreators = 500;
    expect(await bad(JSON.stringify(tampered))).toMatch(/signature is not valid/);
    expect(await bad(signedLicense({}, otherKeys.privateKey).text)).toMatch(/signature is not valid/);
    expect(await bad(signedLicense({ expiresAt: '2026-10-11' }).text)).toBe('This license expired on 2026-10-11 and cannot be installed. Ask for a new license file.');
    // Issued for another server, or before licenses named their server.
    expect(await bad(signedLicense({ serverKey: OTHER_SERVER_KEY }).text)).toBe(
      `This license was issued for another server (server key ${OTHER_SERVER_KEY}). This server's key is ${SERVER_KEY}: ask for a license for this key.`,
    );
    expect((await call(admin, 'POST', '/api/license/check', { content: signedLicense({ serverKey: OTHER_SERVER_KEY }).text })).statusCode).toBe(400);
    const unbound: Partial<LicenseData> = { ...signedLicense().license };
    delete unbound.serverKey;
    expect(await bad(JSON.stringify({ format: 1, license: unbound, signature: 'AAAA' }))).toBe(
      `This license file was made before licenses were issued for one server. Ask for a new license for this server's key (${SERVER_KEY}), shown under Administration → Licenses.`,
    );
    expect(await app.prisma.license.count()).toBe(0);
    expect((await info()).serverKey).toBe(SERVER_KEY);

    const { text, license } = signedLicense({ notes: 'Production' });
    const checked = (await call(admin, 'POST', '/api/license/check', { content: text })).json<LicenseCheckResult>();
    expect(checked).toEqual({ license, warnings: [] });
    expect(await app.prisma.license.count()).toBe(0);

    const installed = await upload(text);
    expect(installed.statusCode).toBe(201);
    const result = installed.json<LicenseUploadResult>();
    expect(result.warnings).toEqual([]);
    expect(result.info).toMatchObject({
      status: 'valid',
      expiresAt: '2027-10-01',
      daysLeft: 354,
      trialStartedAt: null,
      usage: { administrators: 1, botCreators: 1, runners: 0 },
      license: { licenseId: license.licenseId, customer: 'Acme Robotics', administrators: 5, botCreators: 5, runners: 5, notes: 'Production', uploadedBy: 'admin' },
    });
    const audit = await app.prisma.auditLog.findFirstOrThrow({ where: { action: 'LICENSE_UPLOAD' } });
    expect(JSON.parse(audit.details!)).toMatchObject({ licenseId: license.licenseId, customer: 'Acme Robotics', expiresAt: '2027-10-01', administrators: 5, botCreators: 5, runners: 5 });

    // The same license id again is fine (e.g. installed on a second server, or uploaded twice).
    expect((await upload(text)).statusCode).toBe(201);
    expect((await info()).history).toHaveLength(2);

    // The database moved to another server: the license is not in force there.
    const elsewhere = await createTestApp({ scheduler: false, realtime: false, licensePublicKey: PUBLIC_PEM, licenseClock: () => now, serverKey: OTHER_SERVER_KEY });
    try {
      const moved = (await elsewhere.inject({ method: 'GET', url: '/api/license', headers: bearer(admin) })).json<LicenseInfoDto>();
      expect(moved).toMatchObject({ status: 'trial', license: null, serverKey: OTHER_SERVER_KEY, history: [] });
    } finally {
      await elsewhere.close();
    }
    expect((await info()).status).toBe('valid');

    // A license edited in the database is not trusted.
    await app.prisma.license.updateMany({ data: { rawJson: JSON.stringify({ ...JSON.parse(text), license: { ...license, runners: 99 } }) } });
    expect((await info()).status).toBe('trial');
  });

  it('warns before the end, refuses runs after it and takes the newest license that has not expired', async () => {
    await upload(signedLicense({ expiresAt: '2026-12-31' }).text);
    now = new Date('2026-12-15T12:00:00Z');
    expect((await call(admin, 'GET', '/api/license/status')).json<LicenseStatusDto>()).toEqual({ status: 'expiringSoon', expiresAt: '2026-12-31', daysLeft: 16 });

    now = new Date('2027-01-01T00:00:00Z');
    expect((await call(admin, 'GET', '/api/license/status')).json<LicenseStatusDto>()).toMatchObject({ status: 'expired', daysLeft: -1 });
    const developer = (await login(app, 'developer')).body.accessToken;
    const task = await savedTask(developer);
    const refused = await call(developer, 'POST', '/api/executions', { taskId: task.id });
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ message: string }>().message).toBe('The Botream license expired on 2026-12-31. An administrator can upload a new license under Administration → Licenses.');
    expect((await call(developer, 'POST', '/api/executions', { taskId: task.id, debug: { breakpoints: [] } })).statusCode).toBe(403);

    // Schedules and triggers record the refusal where they show their last run.
    const schedule = (await call(developer, 'POST', '/api/schedules', { name: 'Nightly', taskId: task.id, cronExpression: '0 3 * * *' })).json<ScheduleDto>();
    await call(developer, 'POST', `/api/schedules/${schedule.id}/run`);
    let saved = await app.prisma.schedule.findUniqueOrThrow({ where: { id: schedule.id } });
    for (let attempt = 0; attempt < 40 && saved.lastStatus === null; attempt++) {
      await sleep(50);
      saved = await app.prisma.schedule.findUniqueOrThrow({ where: { id: schedule.id } });
    }
    expect(saved).toMatchObject({ lastStatus: 'Failed', lastMessage: expect.stringContaining('The Botream license expired on 2026-12-31') });
    const created = (await call(developer, 'POST', '/api/triggers', { name: 'Hook', type: 'webhook', taskId: task.id })).json<{ trigger: { id: number; webhookPath: string }; webhookToken: string }>();
    await app.inject({ method: 'POST', url: created.trigger.webhookPath, headers: { 'x-botream-token': created.webhookToken, 'content-type': 'application/json' }, payload: '{}' });
    const trigger = await app.prisma.trigger.findUniqueOrThrow({ where: { id: created.trigger.id } });
    expect(trigger).toMatchObject({ lastStatus: 'Failed', lastMessage: expect.stringContaining('The Botream license expired on 2026-12-31') });

    // A new license brings runs back; an older upload that has not expired beats a newer expired one.
    const renewal = signedLicense({ expiresAt: '2028-01-31', customer: 'Acme renewal' });
    expect((await upload(renewal.text)).statusCode).toBe(201);
    expect((await info()).license?.customer).toBe('Acme renewal');
    const noAgent = await call(developer, 'POST', '/api/executions', { taskId: task.id });
    expect(noAgent.statusCode).toBe(409); // gets as far as looking for an agent
  });

  it('refuses additions beyond the licensed users, keeping those already there', async () => {
    // In use: Administrators 1 (admin), Bot Creators 1 (developer; members of Admin are not counted).
    expect((await info()).usage).toEqual({ administrators: 1, botCreators: 1, runners: 0 });
    const small = signedLicense({ administrators: 1, botCreators: 0, runners: 0 });
    const checked = (await call(admin, 'POST', '/api/license/check', { content: small.text })).json<LicenseCheckResult>();
    expect(checked.warnings).toEqual(['1 users outside the Admin role who edit tasks are active, but the license allows 0 Bot Creators. They keep working; no more can be added.']);
    const installed = (await upload(small.text)).json<LicenseUploadResult>();
    expect(installed.warnings).toHaveLength(1);
    expect(installed.info.warnings).toHaveLength(1);
    expect((await login(app, 'developer')).status).toBe(200); // still works

    await upload(signedLicense({ administrators: 1, botCreators: 1, runners: 1 }).text);
    const newUser = (username: string, roles: string[]) => call(admin, 'POST', '/api/users', { username, email: `${username}@test.local`, password: 'Passw0rd-Test', roles });
    const refused = await newUser('dev2', ['Developer']);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({
      code: 'LICENSE_LIMIT',
      message:
        'The license allows 1 Bot Creator (users outside the Admin role who edit tasks) and 1 is in use. Take the permission from another user first, or upload a license with more Bot Creators under Administration → Licenses.',
    });
    expect((await newUser('admin2', ['Admin'])).json<{ message: string }>().message).toMatch(/^The license allows 1 Administrator \(users who manage users and roles\) and 1 is in use/);
    expect((await newUser('runner2', ['Runner'])).statusCode).toBe(201);
    // An inactive user takes no seat.
    expect((await call(admin, 'POST', '/api/users', { username: 'dev3', email: 'dev3@test.local', password: 'Passw0rd-Test', roles: ['Developer'], isActive: false })).statusCode).toBe(201);

    const users = await app.prisma.user.findMany({ select: { id: true, username: true } });
    const idOf = (username: string) => users.find((user) => user.username === username)!.id;
    expect((await call(admin, 'PUT', `/api/users/${idOf('runner')}`, { roles: ['Runner', 'Developer'] })).statusCode).toBe(403);
    expect((await call(admin, 'PUT', `/api/users/${idOf('dev3')}`, { isActive: true })).statusCode).toBe(403);
    // Other changes of users who already have a seat are fine.
    expect((await call(admin, 'PUT', `/api/users/${idOf('developer')}`, { firstName: 'Dev' })).statusCode).toBe(200);
    expect((await call(admin, 'PUT', `/api/users/${idOf('developer')}`, { roles: ['Developer', 'Runner'] })).statusCode).toBe(200);

    // A seat freed is a seat to give.
    expect((await call(admin, 'DELETE', `/api/users/${idOf('developer')}`)).statusCode).toBe(204);
    expect((await call(admin, 'PUT', `/api/users/${idOf('dev3')}`, { isActive: true })).statusCode).toBe(200);

    // A role that gains Edit tasks gives it to all of its active users.
    const runnerRole = await app.prisma.role.findUniqueOrThrow({ where: { name: 'Runner' } });
    const roleChange = await call(admin, 'PUT', `/api/roles/${runnerRole.id}`, { permissions: ['tasks.run', 'tasks.edit'] });
    expect(roleChange.statusCode).toBe(403);
    expect((await call(admin, 'PUT', `/api/roles/${runnerRole.id}`, { permissions: ['tasks.run', 'tasks.debug'] })).statusCode).toBe(200);

    // A new Admin takes only an Administrator seat, though every Bot Creator seat is in use;
    // taking Admin away while keeping Edit tasks needs a Bot Creator seat.
    await upload(signedLicense({ administrators: 2, botCreators: 1, runners: 1 }).text);
    expect((await newUser('admin2', ['Admin'])).statusCode).toBe(201);
    expect((await info()).usage).toMatchObject({ administrators: 2, botCreators: 1 });
    const admin2 = (await app.prisma.user.findUniqueOrThrow({ where: { username: 'admin2' } })).id;
    expect((await call(admin, 'PUT', `/api/users/${admin2}`, { roles: ['Developer'] })).statusCode).toBe(403);
    expect((await call(admin, 'PUT', `/api/users/${admin2}`, { roles: ['Admin', 'Developer'] })).statusCode).toBe(200);
  });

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
      "'Desk-2' is a workstation agent. Schedules run on unattended robot agents (Runner license): choose a robot agent",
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

  it('refuses approving more robot agents than the licensed runners; workstations take no seat', async () => {
    await upload(signedLicense({ runners: 1 }).text);
    await connectAgent('Robot-1'); // approved at once (approval not required); an older agent that does not say counts as a robot
    await expect(connectAgent('Robot-2', true)).rejects.toThrow('The license allows 1 runner (unattended robot agents) and 1 is approved.');
    // Workstation agents connect beyond the runners.
    const desk = await connectAgent('Desk-1', false);
    expect((await info()).usage.runners).toBe(1);
    // Reinstalled as a robot, the workstation needs a seat and has none.
    desk.disconnect();
    await expect(connectAgent('Desk-1', true)).rejects.toThrow('The license allows 1 runner (unattended robot agents)');
    const modes = (await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>().map((agent) => [agent.name, agent.mode]);
    expect(modes).toEqual([
      ['Desk-1', 'workstation'],
      ['Robot-1', 'unknown'],
    ]);

    expect((await call(admin, 'PUT', '/api/settings', { values: { 'agents.requireApproval': true } })).statusCode).toBe(200);
    await connectAgent('Robot-3'); // waits for approval: no seat yet
    const agents = (await call(admin, 'GET', '/api/admin/agents')).json<AdminAgentDto[]>();
    const pending = agents.find((agent) => agent.name === 'Robot-3')!;
    expect(pending.approvalStatus).toBe('Pending');
    const refused = await call(admin, 'PUT', `/api/admin/agents/${pending.id}`, { approvalStatus: 'Approved' });
    expect(refused.statusCode).toBe(403);
    expect(refused.json<{ message: string }>().message).toMatch(/^The license allows 1 runner \(unattended robot agents\)/);

    const first = agents.find((agent) => agent.name === 'Robot-1')!;
    expect((await call(admin, 'PUT', `/api/admin/agents/${first.id}`, { isActive: false })).statusCode).toBe(200);
    expect((await call(admin, 'PUT', `/api/admin/agents/${pending.id}`, { approvalStatus: 'Approved' })).statusCode).toBe(200);
    expect((await call(admin, 'PUT', `/api/admin/agents/${first.id}`, { isActive: true })).statusCode).toBe(403);
    expect((await info()).usage.runners).toBe(1);
  });
});
