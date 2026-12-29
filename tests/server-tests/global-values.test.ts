import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { GlobalValueDto } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let token: string;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  token = (await login(app, 'developer')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(token), ...(payload ? { payload } : {}) });
}

describe('global values', () => {
  it('creates, lists, changes and deletes them, and records each change', async () => {
    const created = await call('POST', '/api/global-values', { name: 'InvoiceFolder', type: 'string', value: 'C:\\In', description: 'Where invoices arrive' });
    expect(created.statusCode).toBe(201);
    const folder = created.json<GlobalValueDto>();
    expect(folder).toMatchObject({ name: 'InvoiceFolder', type: 'string', value: 'C:\\In', description: 'Where invoices arrive', updatedBy: 'developer' });
    await call('POST', '/api/global-values', { name: 'Limits', type: 'list', value: '[10, 20]' });

    expect((await call('GET', '/api/global-values')).json<GlobalValueDto[]>().map((global) => global.name)).toEqual(['InvoiceFolder', 'Limits']);

    const changed = await call('PUT', `/api/global-values/${folder.id}`, { value: 'D:\\Invoices' });
    expect(changed.json<GlobalValueDto>()).toMatchObject({ value: 'D:\\Invoices', description: 'Where invoices arrive' });
    const retyped = await call('PUT', `/api/global-values/${folder.id}`, { name: 'MaxAmount', type: 'number', value: '5000' });
    expect(retyped.json<GlobalValueDto>()).toMatchObject({ name: 'MaxAmount', type: 'number', value: '5000' });

    expect((await call('DELETE', `/api/global-values/${folder.id}`)).statusCode).toBe(204);
    const actions = (await app.prisma.auditLog.findMany({ where: { entityType: 'GlobalValue' }, orderBy: { id: 'asc' } })).map((entry) => entry.action);
    expect(actions).toEqual(['GLOBAL_VALUE_CREATE', 'GLOBAL_VALUE_CREATE', 'GLOBAL_VALUE_UPDATE', 'GLOBAL_VALUE_UPDATE', 'GLOBAL_VALUE_DELETE']);
  });

  it('checks names and values against their type', async () => {
    const problem = async (payload: object) => (await call('POST', '/api/global-values', payload)).json<{ message: string; issues?: { message: string }[] }>();
    expect((await problem({ name: '1st', type: 'string', value: 'x' })).issues?.[0]?.message).toContain('letters, digits and underscores');
    expect((await problem({ name: 'System', type: 'string', value: 'x' })).issues?.[0]?.message).toBe('This name is reserved');
    expect((await problem({ name: 'Limit', type: 'number', value: 'many' })).issues?.[0]?.message).toContain('needs a number');
    expect((await problem({ name: 'Limit', type: 'number', value: '' })).issues?.[0]?.message).toBe('Enter a number value');
    expect((await problem({ name: 'Copy', type: 'string', value: '$other$' })).issues?.[0]?.message).toContain('cannot refer to a variable');
    expect((await problem({ name: 'Mails', type: 'list', value: 'a, b' })).issues?.[0]?.message).toContain('JSON array');

    const limit = (await call('POST', '/api/global-values', { name: 'Limit', type: 'number', value: '10' })).json<GlobalValueDto>();
    // Names are unique the way tasks use them (not case-sensitive).
    expect((await call('POST', '/api/global-values', { name: 'limit', type: 'string', value: 'x' })).statusCode).toBe(409);
    // A new value alone must fit the type the value keeps.
    expect((await call('PUT', `/api/global-values/${limit.id}`, { value: 'ten' })).statusCode).toBe(400);
    expect((await call('PUT', `/api/global-values/${limit.id}`, { type: 'string' })).statusCode).toBe(400);
  });

  it('is for the roles that build tasks', async () => {
    token = (await login(app, 'runner')).body.accessToken;
    expect((await call('GET', '/api/global-values')).statusCode).toBe(403);
    expect((await call('POST', '/api/global-values', { name: 'X', type: 'string', value: 'x' })).statusCode).toBe(403);
    token = (await login(app, 'admin')).body.accessToken;
    expect((await call('GET', '/api/global-values')).statusCode).toBe(200);
  });
});
