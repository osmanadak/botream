import {
  serializeDsl,
  upgradeCommandReferences,
  validateCommands,
  VARIABLE_SYNTAX_VERSION,
  withCanonicalLineNumbers,
  type Command,
  type CreateTaskRequest,
  type SaveTaskVersionRequest,
  type TaskDetailDto,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
  type UpdateTaskRequest,
  type listTasksQuerySchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { FolderService } from './folder-service.js';

type ListTasksInput = z.output<typeof listTasksQuerySchema>;

const TASK_INCLUDE = {
  createdBy: { select: { username: true } },
  currentVersion: true,
} satisfies Prisma.TaskInclude;

type TaskWithRelations = Prisma.TaskGetPayload<{ include: typeof TASK_INCLUDE }>;

function toSummary(task: TaskWithRelations): TaskSummaryDto {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    folderId: task.folderId,
    versionNumber: task.currentVersion?.versionNumber ?? null,
    createdBy: task.createdBy.username,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

/**
 * Commands of a stored task version. Versions saved before enclosed variable references
 * (`syntaxVersion` 1: `$name`) are upgraded to `$name$` as they are read; the stored rows stay
 * as they were (versions are immutable).
 */
export function parseStoredCommands(version: { commandsJson: string; syntaxVersion: number }): Command[] {
  const commands = JSON.parse(version.commandsJson) as Command[];
  return version.syntaxVersion < VARIABLE_SYNTAX_VERSION ? upgradeCommandReferences(commands) : commands;
}

/** DSL text of a stored version, in the current syntax. */
function storedDslText(version: { commandsJson: string; dslText: string | null; syntaxVersion: number }): string {
  return version.syntaxVersion < VARIABLE_SYNTAX_VERSION ? serializeDsl(parseStoredCommands(version)) : (version.dslText ?? '');
}

export class TaskService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly folders: FolderService,
    private readonly audit: AuditService,
  ) {}

  async list(query: ListTasksInput): Promise<TaskSummaryDto[]> {
    const where: Prisma.TaskWhereInput = { isActive: true };
    if (query.folderId === 'root') where.folderId = null;
    else if (query.folderId !== undefined) where.folderId = query.folderId;
    if (query.search) {
      where.OR = [{ name: { contains: query.search } }, { description: { contains: query.search } }];
    }
    const tasks = await this.prisma.task.findMany({ where, include: TASK_INCLUDE, orderBy: { name: 'asc' } });
    return tasks.map(toSummary);
  }

  async get(id: number): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id);
    const [inputs, outputs] = await Promise.all([
      this.prisma.taskInput.findMany({ where: { taskId: id }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.taskOutput.findMany({ where: { taskId: id }, orderBy: { sortOrder: 'asc' } }),
    ]);
    return {
      ...toSummary(task),
      commands: task.currentVersion ? parseStoredCommands(task.currentVersion) : [],
      dslText: task.currentVersion ? storedDslText(task.currentVersion) : '',
      inputs: inputs.map((input) => ({
        name: input.name,
        type: input.variableType,
        defaultValue: input.defaultValue,
        isRequired: input.isRequired,
      })),
      outputs: outputs.map((output) => ({ name: output.name, type: output.variableType })),
    };
  }

  async create(input: CreateTaskRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    if (input.folderId) await this.folders.getOrThrow(input.folderId);
    await this.assertNameFree(input.name, input.folderId ?? null);
    const task = await this.prisma.task.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        folderId: input.folderId ?? null,
        createdById: actor.id,
      },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskCreate,
      entityType: 'Task',
      entityId: task.id,
      details: { name: task.name },
      ipAddress,
    });
    return this.get(task.id);
  }

  async update(id: number, input: UpdateTaskRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id);
    if (input.folderId) await this.folders.getOrThrow(input.folderId);
    // Names are unique within a folder: check the new name and/or the folder it moves to.
    const name = input.name ?? task.name;
    const folderId = input.folderId !== undefined ? input.folderId : task.folderId;
    if (name !== task.name || folderId !== task.folderId) await this.assertNameFree(name, folderId, id);

    await this.prisma.task.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
      },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskUpdate,
      entityType: 'Task',
      entityId: id,
      details: { changedFields: Object.keys(input) },
      ipAddress,
    });
    return this.get(id);
  }

  /** Deletes a task with all its versions. Tasks with execution history or schedules cannot be deleted. */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const task = await this.getOrThrow(id);
    const [executions, schedules] = await Promise.all([
      this.prisma.execution.count({ where: { taskId: id } }),
      this.prisma.schedule.count({ where: { taskId: id } }),
    ]);
    if (executions > 0 || schedules > 0) {
      throw AppError.conflict('This task has execution history or schedules and cannot be deleted');
    }
    await this.prisma.$transaction([
      // Break the Task → current version reference before the versions are cascade-deleted.
      this.prisma.task.update({ where: { id }, data: { currentVersionId: null } }),
      this.prisma.task.delete({ where: { id } }),
    ]);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskDelete,
      entityType: 'Task',
      entityId: id,
      details: { name: task.name },
      ipAddress,
    });
  }

  /**
   * Saves the editor contents as a new immutable version.
   * Commands must be valid; `baseVersionNumber` guards against overwriting someone else's save.
   */
  async saveVersion(id: number, input: SaveTaskVersionRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id);
    const currentNumber = task.currentVersion?.versionNumber ?? null;
    if (currentNumber !== input.baseVersionNumber) {
      throw AppError.conflict(
        `This task was saved by someone else (now version ${currentNumber}). Reload to get the latest version.`,
      );
    }

    const errors = validateCommands(input.commands).filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length > 0) {
      throw AppError.badRequest(
        `The task has ${errors.length} error${errors.length === 1 ? '' : 's'}. Fix them before saving.`,
        errors.map((error) => ({ path: error.commandId ?? '', message: error.message })),
      );
    }

    const commands = withCanonicalLineNumbers(input.commands);
    const versionNumber = (currentNumber ?? 0) + 1;

    await this.prisma.$transaction(async (tx) => {
      const version = await tx.taskVersion.create({
        data: {
          taskId: id,
          versionNumber,
          commandsJson: JSON.stringify(commands),
          dslText: serializeDsl(commands),
          syntaxVersion: VARIABLE_SYNTAX_VERSION,
          notes: input.notes ?? null,
          createdById: actor.id,
        },
      });
      await tx.task.update({ where: { id }, data: { currentVersionId: version.id } });
      await this.syncDeclarations(tx, id, commands);
    });

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskVersionCreate,
      entityType: 'Task',
      entityId: id,
      details: { versionNumber },
      ipAddress,
    });
    return this.get(id);
  }

  async listVersions(id: number): Promise<TaskVersionSummaryDto[]> {
    await this.getOrThrow(id);
    const versions = await this.prisma.taskVersion.findMany({
      where: { taskId: id },
      include: { createdBy: { select: { username: true } } },
      orderBy: { versionNumber: 'desc' },
    });
    return versions.map((version) => ({
      versionNumber: version.versionNumber,
      notes: version.notes,
      createdBy: version.createdBy.username,
      createdAt: version.createdAt.toISOString(),
    }));
  }

  async getVersion(id: number, versionNumber: number): Promise<TaskVersionDto> {
    const version = await this.prisma.taskVersion.findUnique({
      where: { taskId_versionNumber: { taskId: id, versionNumber } },
      include: { createdBy: { select: { username: true } } },
    });
    if (!version) throw AppError.notFound('Version not found');
    return {
      versionNumber: version.versionNumber,
      notes: version.notes,
      createdBy: version.createdBy.username,
      createdAt: version.createdAt.toISOString(),
      commands: parseStoredCommands(version),
      dslText: storedDslText(version),
    };
  }

  /** Keeps TaskInput/TaskOutput in sync with the `input`/`output` declarations of the saved version. */
  private async syncDeclarations(tx: Prisma.TransactionClient, taskId: number, commands: Command[]): Promise<void> {
    const inputs = commands.filter((command) => command.type === 'input');
    const outputs = commands.filter((command) => command.type === 'output');
    await tx.taskInput.deleteMany({ where: { taskId } });
    await tx.taskOutput.deleteMany({ where: { taskId } });
    if (inputs.length > 0) {
      await tx.taskInput.createMany({
        data: inputs.map((command, index) => ({
          taskId,
          name: command.params.name ?? '',
          variableType: command.params.type ?? 'string',
          defaultValue: command.params.default ?? null,
          isRequired: command.params.required !== 'false',
          sortOrder: index,
        })),
      });
    }
    if (outputs.length > 0) {
      await tx.taskOutput.createMany({
        data: outputs.map((command, index) => ({
          taskId,
          name: command.params.name ?? '',
          variableType: command.params.type ?? 'string',
          sortOrder: index,
        })),
      });
    }
  }

  private async getOrThrow(id: number): Promise<TaskWithRelations> {
    const task = await this.prisma.task.findFirst({ where: { id, isActive: true }, include: TASK_INCLUDE });
    if (!task) throw AppError.notFound('Task not found');
    return task;
  }

  /** Task names are unique within a folder (tasks in different folders may share a name). */
  private async assertNameFree(name: string, folderId: number | null, excludeId?: number): Promise<void> {
    const existing = await this.prisma.task.findFirst({
      where: { name, folderId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    });
    if (existing) throw AppError.conflict(folderId === null ? `A task named '${name}' already exists outside folders` : `A task named '${name}' already exists in this folder`);
  }
}
