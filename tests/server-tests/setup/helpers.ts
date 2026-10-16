import bcrypt from 'bcryptjs';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { DEFAULT_ROLES, type AuthResponse } from '@task1/shared';
import { buildApp, type BuildAppOptions } from '../../../server/src/app.js';
import { loadEnv } from '../../../server/src/config/env.js';
import { REFRESH_COOKIE } from '../../../server/src/routes/auth.js';
import { getTestDatabaseUrl } from './test-database.js';

export const TEST_PASSWORD = 'Passw0rd-Test';
export const GRACE_SECONDS = 1;
export const TEST_AGENT_TOKEN = 'test-agent-token-'.padEnd(32, 'x');

/** `env` adds or overrides environment settings (e.g. WEB_ROOT). */
export async function createTestApp(options: BuildAppOptions = {}, env: Record<string, string> = {}): Promise<FastifyInstance> {
  const settings = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: getTestDatabaseUrl(),
    JWT_ACCESS_SECRET: 'test-only-secret-'.padEnd(48, 'x'),
    REFRESH_REUSE_GRACE_SECONDS: String(GRACE_SECONDS),
    LOGIN_RATE_LIMIT_PER_MINUTE: '1000',
    AGENT_REGISTRATION_TOKEN: TEST_AGENT_TOKEN,
    CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    ...env,
  });
  const app = await buildApp(settings, options);
  await app.ready();
  return app;
}

/**
 * Wipes test data and seeds the default roles (Admin, Developer, Runner, User with their default
 * permissions) plus one active user per role (username = lowercase role name).
 */
export async function resetData(app: FastifyInstance): Promise<void> {
  const { prisma } = app;
  await prisma.vault.deleteMany(); // cascades credentials and grants
  await prisma.humanTask.deleteMany();
  await prisma.captureImage.deleteMany(); // a test stopped midway leaves its fixed-id picture behind
  await prisma.execution.deleteMany(); // cascades logs
  await prisma.schedule.deleteMany();
  await prisma.trigger.deleteMany();
  await prisma.workQueue.deleteMany(); // cascades items
  await prisma.agentGroup.deleteMany(); // cascades members
  await prisma.systemSetting.deleteMany(); // also the trial start: every test file starts a fresh trial
  await prisma.license.deleteMany();
  await prisma.agent.deleteMany();
  await prisma.task.updateMany({ data: { currentVersionId: null } });
  await prisma.task.deleteMany(); // cascades versions, inputs, outputs
  await prisma.businessUnit.deleteMany();
  await prisma.globalValue.deleteMany();
  await prisma.taskFolder.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.userSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.role.deleteMany();

  const passwordHash = await bcrypt.hash(TEST_PASSWORD, 4);
  for (const defaults of DEFAULT_ROLES) {
    const role = await prisma.role.create({
      data: { name: defaults.name, description: defaults.description, isSystem: defaults.isSystem, permissionsJson: JSON.stringify(defaults.isSystem ? [] : defaults.permissions) },
    });
    await prisma.user.create({
      data: {
        username: defaults.name.toLowerCase(),
        email: `${defaults.name.toLowerCase()}@test.local`,
        passwordHash,
        roles: { create: [{ roleId: role.id }] },
      },
    });
  }
  // New agents wait for approval by default; most tests connect fake agents and run on them at
  // once, so approval starts off here (tests of the approval flow turn it on).
  await prisma.systemSetting.create({ data: { settingKey: 'agents.requireApproval', settingValue: 'false', category: 'Agents', description: 'Test default' } });
}

/** Gives a user exactly these roles (by name), straight in the database. */
export async function setUserRoles(app: FastifyInstance, username: string, roleNames: string[]): Promise<void> {
  const user = await app.prisma.user.findUniqueOrThrow({ where: { username } });
  const roles = await app.prisma.role.findMany({ where: { name: { in: roleNames } } });
  await app.prisma.userRole.deleteMany({ where: { userId: user.id } });
  await app.prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, roleId: role.id })) });
}

export interface LoginResult {
  status: number;
  body: AuthResponse;
  refreshToken: string | undefined;
  response: LightMyRequestResponse;
}

export async function login(app: FastifyInstance, username: string, password = TEST_PASSWORD): Promise<LoginResult> {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  return {
    status: response.statusCode,
    body: response.json<AuthResponse>(),
    refreshToken: getRefreshCookie(response)?.value,
    response,
  };
}

export function getRefreshCookie(response: LightMyRequestResponse) {
  return response.cookies.find((cookie) => cookie.name === REFRESH_COOKIE);
}

export function refresh(app: FastifyInstance, refreshToken: string) {
  return app.inject({ method: 'POST', url: '/api/auth/refresh', cookies: { [REFRESH_COOKIE]: refreshToken } });
}

export function bearer(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
