import bcrypt from 'bcryptjs';
import type { PrismaClient } from '../generated/prisma/client.js';

const BCRYPT_ROUNDS = 12;

export const ROLES = [
  { name: 'Admin', description: 'System Administrator with full access' },
  { name: 'Developer', description: 'Task creator and developer' },
  { name: 'Runner', description: 'Can only execute tasks assigned to them' },
  { name: 'User', description: 'General user with read-only access where permitted' },
] as const;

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

/** Roles and default settings; existing rows are left as they are. */
export async function ensureBaseData(prisma: PrismaClient): Promise<void> {
  for (const role of ROLES) {
    await prisma.role.upsert({ where: { name: role.name }, update: {}, create: role });
  }
  for (const setting of SYSTEM_SETTINGS) {
    await prisma.systemSetting.upsert({ where: { settingKey: setting.settingKey }, update: {}, create: setting });
  }
}

/** Creates the administrator unless the username is taken; returns whether it was created. */
export async function ensureAdmin(prisma: PrismaClient, admin: { username: string; email: string; password: string }): Promise<boolean> {
  if (await prisma.user.findUnique({ where: { username: admin.username } })) return false;
  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'Admin' } });
  await prisma.user.create({
    data: {
      username: admin.username,
      email: admin.email,
      passwordHash: await bcrypt.hash(admin.password, BCRYPT_ROUNDS),
      firstName: 'System',
      lastName: 'Admin',
      roleId: adminRole.id,
    },
  });
  return true;
}
