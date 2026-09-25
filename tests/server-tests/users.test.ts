import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PaginatedUsers, UserDto } from '@task1/shared';
import { bearer, createTestApp, login, refresh, resetAuthData } from './setup/helpers.js';

let app: FastifyInstance;
let adminToken: string;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetAuthData(app);
  adminToken = (await login(app, 'admin')).body.accessToken;
});

function asAdmin(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  return app.inject({ method, url, headers: bearer(adminToken), ...(payload ? { payload } : {}) });
}

async function userId(username: string): Promise<number> {
  return (await app.prisma.user.findUniqueOrThrow({ where: { username } })).id;
}

const newUser = {
  username: 'jane.doe',
  email: 'jane@test.local',
  password: 'Secret123',
  firstName: 'Jane',
  role: 'Developer',
};

describe('authorization', () => {
  it.each(['developer', 'runner', 'user'])('forbids %s from managing users', async (username) => {
    const { body } = await login(app, username);
    const response = await app.inject({ method: 'GET', url: '/api/users', headers: bearer(body.accessToken) });
    expect(response.statusCode).toBe(403);
  });
});

describe('GET /api/users', () => {
  it('lists users with pagination and never exposes password hashes', async () => {
    const response = await asAdmin('GET', '/api/users?page=1&pageSize=2');
    expect(response.statusCode).toBe(200);
    const body = response.json<PaginatedUsers>();
    expect(body.total).toBe(4);
    expect(body.items).toHaveLength(2);
    expect(response.body).not.toContain('passwordHash');
  });

  it('filters by search text', async () => {
    const body = (await asAdmin('GET', '/api/users?search=runner')).json<PaginatedUsers>();
    expect(body.items.map((user) => user.username)).toEqual(['runner']);
  });
});

describe('POST /api/users', () => {
  it('creates a user who can then log in, and audits it', async () => {
    const response = await asAdmin('POST', '/api/users', newUser);
    expect(response.statusCode).toBe(201);
    expect(response.json<UserDto>()).toMatchObject({ username: 'jane.doe', role: 'Developer', isActive: true });

    expect((await login(app, 'jane.doe', 'Secret123')).status).toBe(200);
    const audit = await app.prisma.auditLog.findFirstOrThrow({ where: { action: 'USER_CREATE' } });
    expect(audit.details).not.toContain('Secret123');
  });

  it('rejects duplicate usernames and emails with 409', async () => {
    await asAdmin('POST', '/api/users', newUser);
    expect((await asAdmin('POST', '/api/users', { ...newUser, email: 'other@test.local' })).statusCode).toBe(409);
    expect((await asAdmin('POST', '/api/users', { ...newUser, username: 'other' })).statusCode).toBe(409);
  });

  it('rejects weak passwords and invalid input with 400', async () => {
    expect((await asAdmin('POST', '/api/users', { ...newUser, password: 'short' })).statusCode).toBe(400);
    expect((await asAdmin('POST', '/api/users', { ...newUser, role: 'Superuser' })).statusCode).toBe(400);
    expect((await asAdmin('POST', '/api/users', { ...newUser, email: 'not-an-email' })).statusCode).toBe(400);
  });
});

describe('PUT /api/users/:id', () => {
  it('updates profile fields and role', async () => {
    const id = await userId('runner');
    const response = await asAdmin('PUT', `/api/users/${id}`, { firstName: 'Rita', role: 'Developer' });
    expect(response.statusCode).toBe(200);
    expect(response.json<UserDto>()).toMatchObject({ firstName: 'Rita', role: 'Developer' });
  });

  it('revokes existing sessions when the password changes', async () => {
    const { refreshToken } = await login(app, 'runner');
    await asAdmin('PUT', `/api/users/${await userId('runner')}`, { password: 'NewSecret123' });
    expect((await refresh(app, refreshToken!)).statusCode).toBe(401);
    expect((await login(app, 'runner', 'NewSecret123')).status).toBe(200);
  });

  it('prevents admins from demoting or deactivating themselves', async () => {
    const id = await userId('admin');
    expect((await asAdmin('PUT', `/api/users/${id}`, { role: 'Developer' })).statusCode).toBe(400);
    expect((await asAdmin('PUT', `/api/users/${id}`, { isActive: false })).statusCode).toBe(400);
  });

  it('allows demoting another admin while an active admin remains', async () => {
    const created = (await asAdmin('POST', '/api/users', { ...newUser, role: 'Admin' })).json<UserDto>();
    expect((await asAdmin('PUT', `/api/users/${created.id}`, { role: 'Developer' })).statusCode).toBe(200);
  });

  it('returns 404 for unknown users', async () => {
    expect((await asAdmin('PUT', '/api/users/999999', { firstName: 'X' })).statusCode).toBe(404);
  });
});

describe('DELETE /api/users/:id', () => {
  it('deactivates the user instead of deleting, blocks login and revokes sessions', async () => {
    const { refreshToken } = await login(app, 'developer');
    const id = await userId('developer');

    expect((await asAdmin('DELETE', `/api/users/${id}`)).statusCode).toBe(204);

    const stored = await app.prisma.user.findUniqueOrThrow({ where: { id } });
    expect(stored.isActive).toBe(false);
    expect((await login(app, 'developer')).status).toBe(401);
    expect((await refresh(app, refreshToken!)).statusCode).toBe(401);
  });

  it('prevents admins from deactivating themselves', async () => {
    expect((await asAdmin('DELETE', `/api/users/${await userId('admin')}`)).statusCode).toBe(400);
  });
});

describe('GET /api/roles', () => {
  it('lists the four system roles', async () => {
    const response = await asAdmin('GET', '/api/roles');
    expect(response.json().map((role: { name: string }) => role.name).sort()).toEqual([
      'Admin',
      'Developer',
      'Runner',
      'User',
    ]);
  });
});
