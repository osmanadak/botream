import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { CredentialDto, VaultDto } from '@botream/shared';
import { bearer, createTestApp, login, resetData } from './setup/helpers.js';

let app: FastifyInstance;
let admin: string;

beforeAll(async () => {
  app = await createTestApp({ realtime: false, scheduler: false });
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetData(app);
  admin = (await login(app, 'admin')).body.accessToken;
});

function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(admin), ...(payload ? { payload } : {}) });
}

describe('error responses', () => {
  it('answers unknown routes with a 404 body', async () => {
    const response = await call('GET', '/api/no-such-route');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ statusCode: 404, code: 'NOT_FOUND', message: 'Route GET /api/no-such-route not found' });
  });

  it('reports malformed JSON as a client error', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/vaults',
      headers: { ...bearer(admin), 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ statusCode: number }>().statusCode).toBe(400);
  });

  it('turns validation failures into 400 with issues', async () => {
    const response = await call('POST', '/api/vaults', { name: '' });
    expect(response.statusCode).toBe(400);
    expect(response.json<{ code: string; issues: unknown[] }>()).toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('never exposes internals of unexpected errors', async () => {
    const failure = vi.spyOn(app.prisma.systemSetting, 'findMany').mockRejectedValueOnce(new Error('database password is hunter2'));
    const response = await call('GET', '/api/settings');
    failure.mockRestore();
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' });
  });
});

describe('vault and credential maintenance', () => {
  it('renames and deletes vaults and credentials', async () => {
    const vault = (await call('POST', '/api/vaults', { name: 'Old name' })).json<VaultDto>();
    const renamed = await call('PUT', `/api/vaults/${vault.id}`, { name: 'Production', description: 'Live systems' });
    expect(renamed.json<VaultDto>()).toMatchObject({ name: 'Production', description: 'Live systems' });

    const credential = (
      await call('POST', `/api/vaults/${vault.id}/credentials`, { name: 'ERP', username: 'bot', password: 'first-secret' })
    ).json<CredentialDto>();
    const updated = await call('PUT', `/api/credentials/${credential.id}`, { username: 'erp.bot', password: 'second-secret' });
    expect(updated.statusCode).toBe(200);
    expect(updated.body).not.toContain('second-secret');
    expect(updated.json<CredentialDto>().username).toBe('erp.bot');

    expect((await call('DELETE', `/api/credentials/${credential.id}`)).statusCode).toBe(204);
    expect((await call('PUT', `/api/credentials/${credential.id}`, { username: 'x' })).statusCode).toBe(404);
    expect((await call('DELETE', `/api/vaults/${vault.id}`)).statusCode).toBe(204);
    expect((await call('GET', '/api/vaults')).json<VaultDto[]>()).toHaveLength(0);
  });
});
