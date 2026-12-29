import bcrypt from 'bcryptjs';
import { ADMIN_ROLE_NAME, DEFAULT_ROLES } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';

const BCRYPT_ROUNDS = 12;

export const ROLES = DEFAULT_ROLES;

const SYSTEM_SETTINGS = [
  { settingKey: 'AgentHeartbeatTimeoutSeconds', settingValue: '300', description: 'Time before an agent is considered offline', category: 'Agents' },
  { settingKey: 'MaxConcurrentExecutions', settingValue: '50', description: 'Maximum number of concurrent task executions globally', category: 'Execution' },
  { settingKey: 'SessionTimeoutMinutes', settingValue: '120', description: 'Idle timeout for user sessions', category: 'Security' },
  {
    settingKey: 'PasswordPolicyRegex',
    settingValue: '^.*(?=.{8,})(?=.*[a-zA-Z])(?=.*\\d)(?=.*[!#$%&? "]).*$',
    description: 'Regex for password complexity requirements',
    category: 'Security',
  },
] as const;

/**
 * The default roles (only into a database without roles: roles an administrator renamed or deleted
 * are not brought back), the system role (Admin) always, and default settings. Existing rows are
 * left as they are.
 */
export async function ensureBaseData(prisma: PrismaClient): Promise<void> {
  const hasRoles = (await prisma.role.count()) > 0;
  for (const role of DEFAULT_ROLES) {
    if (hasRoles && !role.isSystem) continue;
    const data = { name: role.name, description: role.description, isSystem: role.isSystem, permissionsJson: JSON.stringify(role.isSystem ? [] : role.permissions) };
    if (role.isSystem) {
      const system = await prisma.role.findFirst({ where: { isSystem: true } });
      if (system) continue;
      await prisma.role.upsert({ where: { name: role.name }, update: { isSystem: true }, create: data });
    } else {
      await prisma.role.upsert({ where: { name: role.name }, update: {}, create: data });
    }
  }
  for (const setting of SYSTEM_SETTINGS) {
    await prisma.systemSetting.upsert({ where: { settingKey: setting.settingKey }, update: {}, create: setting });
  }
}

/** Creates the administrator (with the Admin role) unless the username is taken; returns whether it was created. */
export async function ensureAdmin(prisma: PrismaClient, admin: { username: string; email: string; password: string }): Promise<boolean> {
  if (await prisma.user.findUnique({ where: { username: admin.username } })) return false;
  const adminRole = (await prisma.role.findFirst({ where: { isSystem: true } })) ?? (await prisma.role.findUniqueOrThrow({ where: { name: ADMIN_ROLE_NAME } }));
  await prisma.user.create({
    data: {
      username: admin.username,
      email: admin.email,
      passwordHash: await bcrypt.hash(admin.password, BCRYPT_ROUNDS),
      firstName: 'System',
      lastName: 'Admin',
      roles: { create: [{ roleId: adminRole.id }] },
    },
  });
  return true;
}
