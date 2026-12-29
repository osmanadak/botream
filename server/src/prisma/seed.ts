import { z } from 'zod';
import { ROLES, ensureAdmin, ensureBaseData } from '../setup/seed-data.js';
import { disconnectPrisma, getPrisma } from './client.js';

const seedEnvSchema = z.object({
  SEED_ADMIN_USERNAME: z.string().min(1).default('admin'),
  SEED_ADMIN_EMAIL: z.email().default('admin@botream.local'),
  SEED_ADMIN_PASSWORD: z.string().min(8, 'SEED_ADMIN_PASSWORD must be at least 8 characters'),
});

/** Development seed (`pnpm db:seed`): roles, default settings and the first admin from server/.env. */
async function seed(): Promise<void> {
  const seedEnv = seedEnvSchema.parse(process.env);
  const prisma = getPrisma();

  await ensureBaseData(prisma);
  console.info(`Roles and default settings ensured: ${ROLES.map((role) => role.name).join(', ')}`);

  // Never overwrite an existing admin's password on re-seed.
  const created = await ensureAdmin(prisma, {
    username: seedEnv.SEED_ADMIN_USERNAME,
    email: seedEnv.SEED_ADMIN_EMAIL,
    password: seedEnv.SEED_ADMIN_PASSWORD,
  });
  console.info(`Admin user '${seedEnv.SEED_ADMIN_USERNAME}' ${created ? 'created' : 'already exists, skipped'}`);
}

seed()
  .catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
