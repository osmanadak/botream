import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { disconnectPrisma, getPrisma } from './client.js';

const BCRYPT_ROUNDS = 12;

const ROLES = [
  { name: 'Admin', description: 'System Administrator with full access' },
  { name: 'Developer', description: 'Task creator and developer' },
  { name: 'Runner', description: 'Can only execute tasks assigned to them' },
  { name: 'User', description: 'General user with read-only access where permitted' },
] as const;

const SYSTEM_SETTINGS = [
  {
    settingKey: 'AgentHeartbeatTimeoutSeconds',
    settingValue: '300',
    description: 'Time before an agent is considered offline',
    category: 'Agents',
  },
  {
    settingKey: 'MaxConcurrentExecutions',
    settingValue: '50',
    description: 'Maximum number of concurrent task executions globally',
    category: 'Execution',
  },
  {
    settingKey: 'SessionTimeoutMinutes',
    settingValue: '120',
    description: 'Idle timeout for user sessions',
    category: 'Security',
  },
  {
    settingKey: 'PasswordPolicyRegex',
    settingValue: '^.*(?=.{8,})(?=.*[a-zA-Z])(?=.*\\d)(?=.*[!#$%&? "]).*$',
    description: 'Regex for password complexity requirements',
    category: 'Security',
  },
] as const;

const seedEnvSchema = z.object({
  SEED_ADMIN_USERNAME: z.string().min(1).default('admin'),
  SEED_ADMIN_EMAIL: z.email().default('admin@task1.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8, 'SEED_ADMIN_PASSWORD must be at least 8 characters'),
});

async function seed(): Promise<void> {
  const seedEnv = seedEnvSchema.parse(process.env);
  const prisma = getPrisma();

  for (const role of ROLES) {
    await prisma.role.upsert({ where: { name: role.name }, update: {}, create: role });
  }
  console.info(`Roles ensured: ${ROLES.map((role) => role.name).join(', ')}`);

  const adminRole = await prisma.role.findUniqueOrThrow({ where: { name: 'Admin' } });
  const existingAdmin = await prisma.user.findUnique({
    where: { username: seedEnv.SEED_ADMIN_USERNAME },
  });

  // Never overwrite an existing admin's password on re-seed.
  if (existingAdmin) {
    console.info(`Admin user '${seedEnv.SEED_ADMIN_USERNAME}' already exists, skipped`);
  } else {
    await prisma.user.create({
      data: {
        username: seedEnv.SEED_ADMIN_USERNAME,
        email: seedEnv.SEED_ADMIN_EMAIL,
        passwordHash: await bcrypt.hash(seedEnv.SEED_ADMIN_PASSWORD, BCRYPT_ROUNDS),
        firstName: 'System',
        lastName: 'Admin',
        roleId: adminRole.id,
      },
    });
    console.info(`Admin user '${seedEnv.SEED_ADMIN_USERNAME}' created`);
  }

  for (const setting of SYSTEM_SETTINGS) {
    await prisma.systemSetting.upsert({
      where: { settingKey: setting.settingKey },
      update: {},
      create: setting,
    });
  }
  console.info(`System settings ensured: ${SYSTEM_SETTINGS.length}`);
}

seed()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
