import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  bearer,
  createTestApp,
  getRefreshCookie,
  GRACE_SECONDS,
  login,
  refresh,
  resetAuthData,
  sleep,
} from './setup/helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await createTestApp();
});

afterAll(async () => {
  await app.close();
});

beforeEach(async () => {
  await resetAuthData(app);
});

describe('public vs protected routes', () => {
  it('serves the health check without authentication', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/system/health' });
    expect(response.statusCode).toBe(200);
  });

  it('rejects protected routes without a token', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a tampered token', async () => {
    const { body } = await login(app, 'admin');
    const tampered = `${body.accessToken.slice(0, -2)}xx`;
    const response = await app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(tampered) });
    expect(response.statusCode).toBe(401);
  });

  it('returns a JSON 404 for unknown routes', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(response.statusCode).toBe(404);
  });
});

describe('POST /api/auth/login', () => {
  it('returns an access token, the user and an httpOnly refresh cookie', async () => {
    const result = await login(app, 'admin');

    expect(result.status).toBe(200);
    expect(result.body.accessToken).toEqual(expect.any(String));
    expect(result.body.user).toMatchObject({ username: 'admin', role: 'Admin' });
    expect(result.body.user).not.toHaveProperty('passwordHash');

    const cookie = getRefreshCookie(result.response);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Strict');
    expect(cookie?.path).toBe('/api/auth');
  });

  it('stores only a hash of the refresh token', async () => {
    const { refreshToken } = await login(app, 'admin');
    const sessions = await app.prisma.userSession.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.token).not.toBe(refreshToken);
  });

  it('gives the same generic error for unknown users and wrong passwords, and audits both', async () => {
    const wrongPassword = await login(app, 'admin', 'wrong-password1');
    const unknownUser = await login(app, 'nobody', 'wrong-password1');

    expect(wrongPassword.status).toBe(401);
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.response.json().message).toBe(unknownUser.response.json().message);

    const audits = await app.prisma.auditLog.findMany({ where: { action: 'LOGIN_FAILED' } });
    expect(audits).toHaveLength(2);
    expect(audits.map((audit) => audit.details).join()).not.toContain('wrong-password1');
  });

  it('rejects deactivated users', async () => {
    await app.prisma.user.update({ where: { username: 'developer' }, data: { isActive: false } });
    expect((await login(app, 'developer')).status).toBe(401);
  });

  it('validates the request body', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: '' } });
    expect(response.statusCode).toBe(400);
    expect(response.json().issues).toEqual(expect.any(Array));
  });
});

describe('GET /api/auth/me', () => {
  it('returns the current user', async () => {
    const { body } = await login(app, 'developer');
    const response = await app.inject({ method: 'GET', url: '/api/auth/me', headers: bearer(body.accessToken) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ username: 'developer', role: 'Developer' });
  });
});

describe('POST /api/auth/refresh', () => {
  it('rotates the refresh token and issues a new access token', async () => {
    const { refreshToken } = await login(app, 'admin');
    const response = await refresh(app, refreshToken!);

    expect(response.statusCode).toBe(200);
    const rotated = getRefreshCookie(response)?.value;
    expect(rotated).toBeDefined();
    expect(rotated).not.toBe(refreshToken);
    expect(response.json().accessToken).toEqual(expect.any(String));
  });

  it('tolerates a parallel refresh with the old token inside the grace window', async () => {
    const { refreshToken } = await login(app, 'admin');
    expect((await refresh(app, refreshToken!)).statusCode).toBe(200);
    expect((await refresh(app, refreshToken!)).statusCode).toBe(200);
  });

  it('treats reuse after the grace window as theft and revokes every session', async () => {
    const { refreshToken } = await login(app, 'admin');
    const first = await refresh(app, refreshToken!);
    const currentToken = getRefreshCookie(first)!.value;

    await sleep(GRACE_SECONDS * 1000 + 300);
    expect((await refresh(app, refreshToken!)).statusCode).toBe(401);

    // The legitimate, most recent token is now revoked too.
    expect((await refresh(app, currentToken)).statusCode).toBe(401);
    expect(await app.prisma.auditLog.count({ where: { action: 'REFRESH_TOKEN_REUSE_DETECTED' } })).toBe(1);
  });

  it('rejects a missing or unknown token', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/auth/refresh' })).statusCode).toBe(401);
    expect((await refresh(app, 'not-a-real-token')).statusCode).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the session so the refresh token no longer works', async () => {
    const { refreshToken } = await login(app, 'admin');
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      cookies: { t1_refresh: refreshToken! },
    });
    expect(response.statusCode).toBe(204);
    expect((await refresh(app, refreshToken!)).statusCode).toBe(401);
    expect(await app.prisma.auditLog.count({ where: { action: 'LOGOUT' } })).toBe(1);
  });

  it('does not grant grace to a token revoked by logout', async () => {
    const { refreshToken } = await login(app, 'admin');
    await app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { t1_refresh: refreshToken! } });
    // Immediately (inside what would be the grace window) — must still fail.
    expect((await refresh(app, refreshToken!)).statusCode).toBe(401);
  });
});
