/**
 * Small changes to the Task1_Test database that the UI cannot make (run through tsx from the
 * server directory, see `dbTask` in fixtures.ts):
 *   expire-trial   removes uploaded licenses and moves the trial start 40 days back
 *   fresh-trial    removes uploaded licenses and starts the trial now
 */
import { getTestDatabaseUrl } from '../../tests/server-tests/setup/test-database.js';
import { createPrismaClient } from '../../server/src/prisma/client.js';
import { TRIAL_STARTED_SETTING } from '../../server/src/licensing/license-service.js';

const DAY = 24 * 60 * 60 * 1000;
const command = process.argv[2];
const prisma = createPrismaClient(getTestDatabaseUrl());

async function setTrialStart(startedAt: Date): Promise<void> {
  await prisma.license.deleteMany();
  await prisma.systemSetting.upsert({
    where: { settingKey: TRIAL_STARTED_SETTING },
    create: { settingKey: TRIAL_STARTED_SETTING, settingValue: startedAt.toISOString(), category: 'License', description: 'When the 30-day trial started' },
    update: { settingValue: startedAt.toISOString() },
  });
}

try {
  switch (command) {
    case 'expire-trial':
      await setTrialStart(new Date(Date.now() - 40 * DAY));
      break;
    case 'fresh-trial':
      await setTrialStart(new Date());
      break;
    default:
      throw new Error(`Unknown database task: ${command ?? '(none)'}`);
  }
} finally {
  await prisma.$disconnect();
}
