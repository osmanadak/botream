/**
 * Small changes to the Task1_E2E database that the UI cannot make (run through tsx from the
 * server directory, see `dbTask` in fixtures.ts):
 *   expire-trial   removes uploaded licenses and moves the trial start 40 days back
 *   fresh-trial    removes uploaded licenses and starts the trial now
 *   delete-task N  removes task N for good (the API only marks a task as deleted)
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

/** A task made only for a test (no runs, schedules or triggers point at it). */
async function deleteTask(taskId: number): Promise<void> {
  if (!Number.isInteger(taskId)) throw new Error(`delete-task needs a task id, got ${process.argv[3] ?? '(none)'}`);
  // The task points at its current version and the versions at the task: unlink, then delete.
  await prisma.$transaction([
    prisma.task.update({ where: { id: taskId }, data: { currentVersionId: null } }),
    prisma.taskLocalCopy.deleteMany({ where: { taskId } }),
    prisma.taskVersion.deleteMany({ where: { taskId } }),
    prisma.task.delete({ where: { id: taskId } }),
  ]);
}

try {
  switch (command) {
    case 'delete-task':
      await deleteTask(Number(process.argv[3]));
      break;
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
