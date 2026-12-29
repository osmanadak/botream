/**
 * Small changes to the Botream_E2E database that the UI cannot make (run through tsx from the
 * server directory, see `dbTask` in fixtures.ts):
 *   delete-task N  removes task N for good (the API only marks a task as deleted)
 */
import { getTestDatabaseUrl } from '../../tests/server-tests/setup/test-database.js';
import { createPrismaClient } from '../../server/src/prisma/client.js';

const command = process.argv[2];
const prisma = createPrismaClient(getTestDatabaseUrl());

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
    default:
      throw new Error(`Unknown database task: ${command ?? '(none)'}`);
  }
} finally {
  await prisma.$disconnect();
}
