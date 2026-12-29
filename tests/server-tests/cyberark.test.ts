import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { createSecureContext, type TLSSocket } from 'node:tls';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  CREDENTIAL_EVENTS,
  type CredentialDto,
  type CyberArkTestResult,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type TaskDetailDto,
  type VaultDto,
} from '@botream/shared';
import { accountsUrl } from '../../server/src/services/cyberark-client.js';
import { TEST_AGENT_TOKEN, bearer, createTestApp, login, resetData } from './setup/helpers.js';

/**
 * A fake Central Credential Provider (AIMWebService) over HTTPS with a self-signed certificate,
 * and a second one that refuses connections without a client certificate at the TLS level.
 */
const FIXTURES = new URL('./fixtures/cyberark/', import.meta.url);
const FIXTURE_PASSWORD = 'fixture-pass';
const serverPfx = readFileSync(new URL('ccp-server.pfx', FIXTURES));
const clientPfx = readFileSync(new URL('client.pfx', FIXTURES));
const CLIENT_PFX_BASE64 = clientPfx.toString('base64');
const CCP_PASSWORD = 'Ccp-S3cret!from-CyberArk';
const APP_ID = 'Botream';

function pemOf(pfx: Buffer): string {
  const der = (createSecureContext({ pfx, passphrase: FIXTURE_PASSWORD }) as unknown as { context: { getCertificate(): Buffer } }).context.getCertificate();
  return new X509Certificate(der).toString();
}
const SERVER_CA_PEM = pemOf(serverPfx);
const CLIENT_PEM = pemOf(clientPfx);

interface CcpRequest {
  query: URLSearchParams;
  path: string;
  clientCertificate: boolean;
}

const ccp = {
  requests: [] as CcpRequest[],
  /** Answer 403 (like IIS) when the client sent no trusted certificate. */
  requireClientCertificate: false,
};

function startCcp(options: https.ServerOptions): Promise<{ server: https.Server; url: string }> {
  const server = https.createServer(options, (request, response) => {
    const url = new URL(request.url ?? '/', 'https://localhost');
    const socket = request.socket as TLSSocket;
    const query = url.searchParams;
    ccp.requests.push({ query, path: url.pathname, clientCertificate: socket.authorized });
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };

    if (url.pathname !== '/AIMWebService/api/Accounts') {
      response.writeHead(404, { 'content-type': 'text/html' });
      response.end('<html><body>404 - File or directory not found.</body></html>');
      return;
    }
    if (ccp.requireClientCertificate && !socket.authorized) {
      response.writeHead(403, { 'content-type': 'text/html' });
      response.end('<html><body>403.7 - Forbidden: The page requires a client certificate</body></html>');
      return;
    }
    if (query.get('AppID') !== APP_ID) {
      send(403, { ErrorCode: 'APPAP306E', ErrorMsg: `Failed to verify application authentication data: [Application [${query.get('AppID')}] not found]` });
      return;
    }
    const found = (query.get('Safe') === 'RPA' && query.get('Object') === 'svc') || query.get('Query') === 'Safe=RPA;UserName=svc_rpa';
    if (found) {
      send(200, { Content: CCP_PASSWORD, UserName: 'svc_rpa', Address: 'erp.local', Safe: 'RPA', Folder: 'Root', Name: 'svc' });
      return;
    }
    if (query.get('Object') === 'slow') {
      setTimeout(() => send(200, { Content: CCP_PASSWORD, UserName: 'slow' }), 3000);
      return;
    }
    if (query.get('Query') === 'Safe=RPA') {
      send(500, { ErrorCode: 'APPAP227E', ErrorMsg: 'Too many password objects matching query [Safe=RPA] were found' });
      return;
    }
    send(404, {
      ErrorCode: 'APPAP004E',
      ErrorMsg: `Password object matching query [Safe=${query.get('Safe')};Folder=Root;Object=${query.get('Object')}] was not found (Diagnostic Info: 5). Please check that there is a password object that answers your query in the Vault and that both the Provider and the application user have the appropriate permissions needed in order to use the password.`,
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ server, url: `https://localhost:${(server.address() as AddressInfo).port}` })),
  );
}

let app: FastifyInstance;
let baseUrl: string;
let ccpServer: https.Server;
let ccpUrl: string;
let strictServer: https.Server;
let strictUrl: string;
const logLines: string[] = [];
const tokens: Record<string, string> = {};
const sockets: Socket[] = [];

beforeAll(async () => {
  ({ server: ccpServer, url: ccpUrl } = await startCcp({ pfx: serverPfx, passphrase: FIXTURE_PASSWORD, requestCert: true, rejectUnauthorized: false, ca: CLIENT_PEM }));
  ({ server: strictServer, url: strictUrl } = await startCcp({ pfx: serverPfx, passphrase: FIXTURE_PASSWORD, requestCert: true, rejectUnauthorized: true, ca: CLIENT_PEM }));
  app = await createTestApp({ logStream: { write: (line: string) => void logLines.push(line) } }, { LOG_LEVEL: 'trace' });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await app.close();
  ccpServer.closeAllConnections();
  strictServer.closeAllConnections();
  await new Promise((resolve) => ccpServer.close(resolve));
  await new Promise((resolve) => strictServer.close(resolve));
});

beforeEach(async () => {
  await resetData(app);
  for (const user of ['admin', 'developer', 'runner']) tokens[user] = (await login(app, user)).body.accessToken;
  ccp.requests.length = 0;
  ccp.requireClientCertificate = false;
});

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.disconnect();
});

function call(as: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(tokens[as]!), ...(payload ? { payload } : {}) });
}

function settings(overrides: Record<string, unknown> = {}) {
  return { ccpUrl, appId: APP_ID, verifyTls: true, caCertificate: SERVER_CA_PEM, timeoutSeconds: 5, ...overrides };
}

async function createCyberArkVault(overrides: Record<string, unknown> = {}): Promise<VaultDto> {
  const response = await call('admin', 'POST', '/api/vaults', { name: 'CyberArk', type: 'cyberark', cyberArk: settings(overrides) });
  expect(response.statusCode, response.body).toBe(201);
  return response.json<VaultDto>();
}

async function testConnection(cyberArk: Record<string, unknown>, lookup: Record<string, unknown> = { safe: 'RPA', object: 'svc' }, vaultId?: number): Promise<CyberArkTestResult> {
  const response = await call('admin', 'POST', '/api/vaults/test-connection', { cyberArk, lookup, ...(vaultId ? { vaultId } : {}) });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.body).not.toContain(CCP_PASSWORD);
  return response.json<CyberArkTestResult>();
}

describe('CyberArk vaults', () => {
  it('stores the connection encrypted and shows certificates only by name and expiry', async () => {
    const vault = await createCyberArkVault({ clientCertificate: { pfxBase64: CLIENT_PFX_BASE64, password: FIXTURE_PASSWORD } });
    expect(vault).toMatchObject({
      type: 'cyberark',
      cyberArk: { ccpUrl, appId: APP_ID, verifyTls: true, timeoutSeconds: 5, connectionTimeout: null, clientCertificate: { subject: 'CN=botream-provider-client' }, caCertificate: { subject: 'CN=ccp.test.local' } },
    });
    expect(vault.cyberArk?.clientCertificate?.expiresAt).toMatch(/^20\d\d-/);
    const listed = await call('admin', 'GET', '/api/vaults');
    for (const body of [JSON.stringify(vault), listed.body]) {
      expect(body).not.toContain(CLIENT_PFX_BASE64.slice(0, 40));
      expect(body).not.toContain(FIXTURE_PASSWORD);
      expect(body).not.toContain('BEGIN CERTIFICATE');
    }
    const stored = await app.prisma.vault.findUniqueOrThrow({ where: { id: vault.id } });
    expect(stored.providerSettingsEncrypted).toMatch(/^v1:/);
    expect(stored.providerSettingsEncrypted).not.toContain(APP_ID);
    // Users who only use vaults see the type, not the connection.
    expect((await call('developer', 'GET', '/api/vaults')).json<VaultDto[]>()).toMatchObject([{ type: 'cyberark', cyberArk: null }]);

    // An update without certificates keeps them; null removes one.
    const kept = (await call('admin', 'PUT', `/api/vaults/${vault.id}`, { cyberArk: settings({ caCertificate: undefined, timeoutSeconds: 9 }) })).json<VaultDto>();
    expect(kept.cyberArk).toMatchObject({ timeoutSeconds: 9, clientCertificate: { subject: 'CN=botream-provider-client' }, caCertificate: { subject: 'CN=ccp.test.local' } });
    const removed = (await call('admin', 'PUT', `/api/vaults/${vault.id}`, { cyberArk: settings({ clientCertificate: null }) })).json<VaultDto>();
    expect(removed.cyberArk?.clientCertificate).toBeNull();

    const audit = await app.prisma.auditLog.findMany({ where: { entityType: 'Vault' } });
    for (const entry of audit) {
      expect(entry.details ?? '').not.toContain(FIXTURE_PASSWORD);
      expect(entry.details ?? '').not.toContain(CLIENT_PFX_BASE64.slice(0, 40));
    }
  });

  it('refuses a certificate it cannot open and plain http addresses', async () => {
    const wrongPassword = await call('admin', 'POST', '/api/vaults', { name: 'X', type: 'cyberark', cyberArk: settings({ clientCertificate: { pfxBase64: CLIENT_PFX_BASE64, password: 'wrong' } }) });
    expect(wrongPassword.statusCode).toBe(400);
    expect(wrongPassword.json<{ message: string }>().message).toContain('client certificate cannot be opened');
    expect(wrongPassword.body).not.toContain('wrong"');
    const badCa = await call('admin', 'POST', '/api/vaults', { name: 'X', type: 'cyberark', cyberArk: settings({ caCertificate: '-----BEGIN CERTIFICATE-----\nnope\n-----END CERTIFICATE-----' }) });
    expect(badCa.statusCode).toBe(400);
    expect((await call('admin', 'POST', '/api/vaults', { name: 'X', type: 'cyberark', cyberArk: settings({ ccpUrl: 'http://ccp.local' }) })).statusCode).toBe(400);
    expect((await call('admin', 'POST', '/api/vaults', { name: 'X', type: 'cyberark' })).statusCode).toBe(400);
    expect((await call('developer', 'POST', '/api/vaults/test-connection', { cyberArk: settings(), lookup: { safe: 'RPA', object: 'svc' } })).statusCode).toBe(403);
  });

  it('changes the type only while the vault has no credentials', async () => {
    const vault = (await call('admin', 'POST', '/api/vaults', { name: 'Plain' })).json<VaultDto>();
    expect(vault).toMatchObject({ type: 'botream', cyberArk: null });
    expect((await call('admin', 'PUT', `/api/vaults/${vault.id}`, { type: 'cyberark' })).statusCode).toBe(400);
    const switched = await call('admin', 'PUT', `/api/vaults/${vault.id}`, { type: 'cyberark', cyberArk: settings() });
    expect(switched.json<VaultDto>()).toMatchObject({ type: 'cyberark', cyberArk: { appId: APP_ID } });
    await call('admin', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'ERP', cyberArk: { safe: 'RPA', object: 'svc' } });
    const blocked = await call('admin', 'PUT', `/api/vaults/${vault.id}`, { type: 'botream' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json<{ message: string }>().message).toBe('The type of a vault cannot change while it has credentials');
  });

  it('keeps passwords out of CyberArk vaults and lookups out of Botream vaults', async () => {
    const cyberArk = await createCyberArkVault();
    const plain = (await call('admin', 'POST', '/api/vaults', { name: 'Plain' })).json<VaultDto>();
    expect((await call('admin', 'POST', `/api/vaults/${cyberArk.id}/credentials`, { name: 'A', password: 'x' })).statusCode).toBe(400);
    expect((await call('admin', 'POST', `/api/vaults/${plain.id}/credentials`, { name: 'A', cyberArk: { safe: 'RPA', object: 'svc' } })).statusCode).toBe(400);
    expect((await call('admin', 'POST', `/api/vaults/${cyberArk.id}/credentials`, { name: 'A', cyberArk: { safe: 'RPA' } })).statusCode).toBe(400);

    const created = await call('admin', 'POST', `/api/vaults/${cyberArk.id}/credentials`, { name: 'ERP Bot', cyberArk: { safe: 'RPA', folder: '', object: 'svc' } });
    expect(created.statusCode).toBe(201);
    const credential = created.json<CredentialDto>();
    expect(credential).toMatchObject({ username: null, cyberArk: { safe: 'RPA', folder: null, object: 'svc', query: null } });
    const stored = await app.prisma.credential.findUniqueOrThrow({ where: { id: credential.id } });
    expect(stored.passwordEncrypted).toBeNull();
    expect((await call('admin', 'PUT', `/api/credentials/${credential.id}`, { password: 'x' })).statusCode).toBe(400);
    const changed = await call('admin', 'PUT', `/api/credentials/${credential.id}`, { cyberArk: { query: 'Safe=RPA;UserName=svc_rpa' }, username: 'fixed.user' });
    expect(changed.json<CredentialDto>()).toMatchObject({ username: 'fixed.user', cyberArk: { safe: null, object: null, query: 'Safe=RPA;UserName=svc_rpa' } });
  });
});

describe('fetching from the Central Credential Provider', () => {
  it('builds the Accounts address from the lookup', () => {
    const connection = { ccpUrl: 'https://ccp.company.local/', appId: 'Botream RPA', connectionTimeout: 20 };
    expect(accountsUrl(connection, { safe: 'RPA', folder: 'Root', object: 'svc a', query: null }, 'Botream execution 5').toString()).toBe(
      'https://ccp.company.local/AIMWebService/api/Accounts?AppID=Botream+RPA&Safe=RPA&Folder=Root&Object=svc+a&ConnectionTimeout=20&Reason=Botream+execution+5',
    );
    expect(accountsUrl({ ...connection, ccpUrl: 'https://ccp/AIMWebService/api/Accounts', connectionTimeout: null }, { safe: 'X', folder: null, object: 'Y', query: 'Safe=RPA;UserName=a' }).toString()).toBe(
      'https://ccp/AIMWebService/api/Accounts?AppID=Botream+RPA&Query=Safe%3DRPA%3BUserName%3Da',
    );
  });

  it('returns the username on success and maps CyberArk errors to clear messages', async () => {
    const ok = await testConnection(settings());
    expect(ok).toMatchObject({ ok: true, username: 'svc_rpa', errorKind: null });
    expect(ccp.requests.at(-1)!.query.get('Reason')).toBe('Botream connection test by admin');
    expect(await testConnection(settings(), { query: 'Safe=RPA;UserName=svc_rpa' })).toMatchObject({ ok: true, username: 'svc_rpa' });

    const missing = await testConnection(settings(), { safe: 'RPA', object: 'missing' });
    expect(missing).toMatchObject({ ok: false, errorKind: 'notFound', errorCode: 'APPAP004E' });
    expect(missing.message).toContain("CyberArk found no account for safe 'RPA', object 'missing'");

    const wrongApp = await testConnection(settings({ appId: 'Wrong' }));
    expect(wrongApp).toMatchObject({ ok: false, errorKind: 'application', errorCode: 'APPAP306E' });
    expect(wrongApp.message).toContain("CyberArk refused the Application ID 'Wrong'");

    expect(await testConnection(settings(), { query: 'Safe=RPA' })).toMatchObject({ ok: false, errorKind: 'ambiguous', errorCode: 'APPAP227E' });
    // Not a CCP at this address (the web server answers 404 with a page).
    expect(await testConnection(settings({ ccpUrl: `${ccpUrl}/other` }))).toMatchObject({ ok: false, errorKind: 'response' });
    expect(await testConnection(settings({ ccpUrl: 'https://127.0.0.1:1' }))).toMatchObject({ ok: false, errorKind: 'unreachable' });
  });

  it('gives up after the timeout', async () => {
    const result = await testConnection(settings({ timeoutSeconds: 1 }), { safe: 'RPA', object: 'slow' });
    expect(result).toMatchObject({ ok: false, errorKind: 'timeout' });
    expect(result.message).toContain('did not answer within 1 seconds');
    expect(result.durationMs).toBeLessThan(2500);
  });

  it('verifies the TLS certificate unless verification is off', async () => {
    const untrusted = await testConnection(settings({ caCertificate: null }));
    expect(untrusted).toMatchObject({ ok: false, errorKind: 'tls' });
    expect(untrusted.message).toContain('is not trusted');
    expect(await testConnection(settings({ caCertificate: null, verifyTls: false }))).toMatchObject({ ok: true, username: 'svc_rpa' });
    expect(await testConnection(settings())).toMatchObject({ ok: true });
  });

  it('sends the client certificate when the provider requires one', async () => {
    ccp.requireClientCertificate = true;
    expect(await testConnection(settings())).toMatchObject({ ok: false, errorKind: 'authentication' });
    const withCertificate = { clientCertificate: { pfxBase64: CLIENT_PFX_BASE64, password: FIXTURE_PASSWORD } };
    expect(await testConnection(settings(withCertificate))).toMatchObject({ ok: true, username: 'svc_rpa' });
    expect(ccp.requests.at(-1)!.clientCertificate).toBe(true);

    // A saved vault is tested with its stored certificate.
    const vault = await createCyberArkVault(withCertificate);
    expect(await testConnection(settings(), { safe: 'RPA', object: 'svc' }, vault.id)).toMatchObject({ ok: true });

    // A provider that refuses the TLS handshake without a certificate.
    const refused = await testConnection(settings({ ccpUrl: strictUrl }));
    expect(refused).toMatchObject({ ok: false, errorKind: 'certificate' });
    expect(await testConnection(settings({ ccpUrl: strictUrl, ...withCertificate }))).toMatchObject({ ok: true });
  });

  it('tests a credential lookup with its vault connection', async () => {
    const vault = await createCyberArkVault();
    const ok = await call('admin', 'POST', `/api/vaults/${vault.id}/credentials/test`, { lookup: { safe: 'RPA', object: 'svc' } });
    expect(ok.json<CyberArkTestResult>()).toMatchObject({ ok: true, username: 'svc_rpa' });
    expect(ok.body).not.toContain(CCP_PASSWORD);
    const fixed = await call('admin', 'POST', `/api/vaults/${vault.id}/credentials/test`, { lookup: { safe: 'RPA', object: 'svc' }, username: 'fixed.user' });
    expect(fixed.json<CyberArkTestResult>()).toMatchObject({ ok: true, username: 'fixed.user' });
    expect((await call('developer', 'POST', `/api/vaults/${vault.id}/credentials/test`, { lookup: { safe: 'RPA', object: 'svc' } })).statusCode).toBe(403);
    const plain = (await call('admin', 'POST', '/api/vaults', { name: 'Plain' })).json<VaultDto>();
    expect((await call('admin', 'POST', `/api/vaults/${plain.id}/credentials/test`, { lookup: { safe: 'RPA', object: 'svc' } })).statusCode).toBe(400);
    expect(await app.prisma.auditLog.count({ where: { action: 'CREDENTIAL_TEST' } })).toBe(2);
  });

  it('gives the CyberArk password to the agent running an execution, fetching it every time', async () => {
    const vault = await createCyberArkVault();
    await call('admin', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'ERP Bot', cyberArk: { safe: 'RPA', object: 'svc' } });
    await call('admin', 'POST', `/api/vaults/${vault.id}/credentials`, { name: 'Gone', cyberArk: { safe: 'RPA', object: 'missing' } });
    const created = (await call('developer', 'POST', '/api/tasks', { name: 'Uses CyberArk' })).json<TaskDetailDto>();
    await call('developer', 'POST', `/api/tasks/${created.id}/versions`, {
      baseVersionNumber: null,
      commands: [{ id: 'a', type: 'set', params: { name: 'erp', type: 'credential', vault: 'CyberArk', credential: 'ERP Bot' } }],
    });

    let executionId = '';
    const agent = await connectAgent('Robot', (socket, payload) => {
      executionId = payload.executionId;
      void socket.emitWithAck(AGENT_EVENTS.status, { executionId, status: 'Running' }).catch(() => undefined);
    });
    const intruder = await connectAgent('Other', () => undefined);
    const execution = (await call('developer', 'POST', '/api/executions', { taskId: created.id, agentId: await agentIdOf('Robot') })).json<ExecutionDto>();
    await waitFor(async () => (await call('developer', 'GET', `/api/executions/${execution.id}`)).json<ExecutionDto>().status === 'Running');

    const request = { executionId, vault: 'CyberArk', credential: 'ERP Bot' };
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toEqual({ ok: true, username: 'svc_rpa', password: CCP_PASSWORD });
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toEqual({ ok: true, username: 'svc_rpa', password: CCP_PASSWORD });
    // Nothing is cached: CyberArk was asked both times, with the execution as the reason.
    const fetches = ccp.requests.filter((entry) => entry.query.get('Object') === 'svc');
    expect(fetches).toHaveLength(2);
    expect(fetches[0]!.query.get('Reason')).toBe(`Botream execution ${executionId}`);
    // Another agent never reaches CyberArk.
    expect(await intruder.emitWithAck(CREDENTIAL_EVENTS.get, request)).toMatchObject({ ok: false });
    expect(ccp.requests.filter((entry) => entry.query.get('Object') === 'svc')).toHaveLength(2);
    // A CyberArk error reaches the agent as a clear message.
    const failed = (await agent.emitWithAck(CREDENTIAL_EVENTS.get, { ...request, credential: 'Gone' })) as { ok: boolean; reason: string };
    expect(failed.ok).toBe(false);
    expect(failed.reason).toContain("Credential 'Gone' could not be read from CyberArk: CyberArk found no account");

    // A fixed username wins over CyberArk's.
    const erp = await app.prisma.credential.findFirstOrThrow({ where: { name: 'ERP Bot' } });
    await call('admin', 'PUT', `/api/credentials/${erp.id}`, { username: 'erp.fixed' });
    expect(await agent.emitWithAck(CREDENTIAL_EVENTS.get, request)).toEqual({ ok: true, username: 'erp.fixed', password: CCP_PASSWORD });

    const audit = await app.prisma.auditLog.findMany({ where: { action: { startsWith: 'CREDENTIAL_ACCESS' } }, orderBy: { id: 'asc' } });
    expect(audit.map((entry) => entry.action)).toEqual(['CREDENTIAL_ACCESS', 'CREDENTIAL_ACCESS', 'CREDENTIAL_ACCESS_DENIED', 'CREDENTIAL_ACCESS_FAILED', 'CREDENTIAL_ACCESS']);
    expect(audit[0]!.details).toContain('"provider":"cyberark"');
    expect(audit[3]!.details).toContain('"errorCode":"APPAP004E"');
    for (const entry of audit) expect(entry.details).not.toContain(CCP_PASSWORD);
    // Nothing secret reached the log either (it runs at trace level here).
    expect(logLines.length).toBeGreaterThan(0);
    for (const line of logLines) {
      expect(line).not.toContain(CCP_PASSWORD);
      expect(line).not.toContain(FIXTURE_PASSWORD);
    }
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
