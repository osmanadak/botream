import {
  parseHealingPolicy,
  findReferences,
  resolveTaskReference,
  serializeDsl,
  taskReferenceFor,
  TASK_SYNTAX_VERSION,
  upgradeStoredCommands,
  validateCommands,
  withCanonicalLineNumbers,
  type Command,
  type CreateTaskRequest,
  type LocalCopyDto,
  type LocalCopyKind,
  type SaveTaskVersionRequest,
  type TaskDependencyDto,
  type TaskDetailDto,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
  type TaskWorkspace,
  type UpdateTaskRequest,
  type listTasksQuerySchema,
  type pullTaskRequestSchema,
  type pushTaskRequestSchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { FolderService } from './folder-service.js';

type ListTasksInput = z.output<typeof listTasksQuerySchema>;
type PullInput = z.output<typeof pullTaskRequestSchema>;
type PushInput = z.output<typeof pushTaskRequestSchema>;

/** The task with its public version, its puller and the given user's local copy. */
function taskInclude(userId: number) {
  return {
    createdBy: { select: { username: true } },
    pulledBy: { select: { username: true } },
    businessUnit: { select: { name: true } },
    currentVersion: true,
    localCopies: { where: { userId }, include: { version: true } },
  } satisfies Prisma.TaskInclude;
}

type TaskWithRelations = Prisma.TaskGetPayload<{ include: ReturnType<typeof taskInclude> }>;
type LocalCopyWithVersion = TaskWithRelations['localCopies'][number];
type Tx = Prisma.TransactionClient;

/** Public tasks, and the tasks only in this user's local workspace (never pushed). */
function visibleWhere(userId: number): Prisma.TaskWhereInput {
  return { isActive: true, OR: [{ currentVersionId: { not: null } }, { localCopies: { some: { userId } } }] };
}

function toLocalDto(copy: LocalCopyWithVersion | undefined): LocalCopyDto | null {
  if (!copy) return null;
  return {
    kind: copy.kind as LocalCopyKind,
    baseVersionNumber: copy.version?.versionNumber ?? null,
    modified: copy.kind === 'pull' && copy.modified,
    updatedAt: copy.updatedAt.toISOString(),
  };
}

function toSummary(task: TaskWithRelations): TaskSummaryDto {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    folderId: task.folderId,
    versionNumber: task.currentVersion?.versionNumber ?? null,
    pulledBy: task.pulledBy?.username ?? null,
    local: toLocalDto(task.localCopies[0]),
    createdBy: task.createdBy.username,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    performance: {
      measurePerformance: task.measurePerformance,
      businessUnitId: task.businessUnitId,
      businessUnitName: task.businessUnit?.name ?? null,
      unitCount: task.unitCount,
      humanSeconds: task.humanSeconds,
    },
    healingPolicy: parseHealingPolicy(task.healingPolicy),
    requirePassingTests: task.requirePassingTests,
  };
}

/** Identifies what a test ran: the same commands give the same hash (tests then count for pushing). */
export function commandsHash(commands: readonly Command[]): string {
  return sha256(JSON.stringify(commands));
}

/**
 * Commands of a stored task version. Versions saved with an older syntax (`syntaxVersion` 1:
 * open `$name` references; 2: `capture --action:type`) are upgraded as they are read; the
 * stored rows stay as they were (versions are immutable).
 */
export function parseStoredCommands(version: { commandsJson: string; syntaxVersion: number }): Command[] {
  const commands = JSON.parse(version.commandsJson) as Command[];
  return version.syntaxVersion < TASK_SYNTAX_VERSION ? upgradeStoredCommands(commands, version.syntaxVersion) : commands;
}

/** Commands of a local copy: a pulled draft, or the version a clone was made of. */
export function localCopyCommands(copy: { kind: string; commandsJson: string | null; syntaxVersion: number; version: { commandsJson: string; syntaxVersion: number } | null }): Command[] {
  if (copy.kind === 'pull') return parseStoredCommands({ commandsJson: copy.commandsJson ?? '[]', syntaxVersion: copy.syntaxVersion });
  return copy.version ? parseStoredCommands(copy.version) : [];
}

/** DSL text of a stored version, in the current syntax. */
function storedDslText(version: { commandsJson: string; dslText: string | null; syntaxVersion: number }): string {
  return version.syntaxVersion < TASK_SYNTAX_VERSION ? serializeDsl(parseStoredCommands(version)) : (version.dslText ?? '');
}

/** The interface runtask callers map to: the `input`/`output` declarations. */
function declaredInterface(commands: readonly Command[]): Pick<TaskDetailDto, 'inputs' | 'outputs'> {
  return {
    inputs: commands
      .filter((command) => command.type === 'input')
      .map((command) => ({
        name: command.params.name ?? '',
        type: command.params.type ?? 'string',
        defaultValue: command.params.default ?? null,
        isRequired: command.params.required !== 'false',
      })),
    outputs: commands
      .filter((command) => command.type === 'output')
      .map((command) => ({ name: command.params.name ?? '', type: command.params.type ?? 'string' })),
  };
}

/** Every static `runtask --name` value in the tree (dynamic names are only known at run time). */
function calledTaskNames(commands: readonly Command[]): string[] {
  const names: string[] = [];
  const visit = (list: readonly Command[]) => {
    for (const command of list) {
      const name = command.params.name;
      if (command.type === 'runtask' && name && findReferences(name).length === 0) names.push(name);
      if (command.body) visit(command.body);
      command.branches?.forEach((clause) => visit(clause.body));
    }
  };
  visit(commands);
  return names;
}

function assertValid(commands: readonly Command[], verb: string): void {
  const errors = validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error');
  if (errors.length > 0) {
    throw AppError.badRequest(
      `The task has ${errors.length} error${errors.length === 1 ? '' : 's'}. Fix them before ${verb}.`,
      errors.map((error) => ({ path: error.commandId ?? '', message: error.message })),
    );
  }
}

/**
 * Tasks and their versions, in two workspaces. Public holds the pushed versions everyone runs.
 * Each user's local workspace holds the tasks they pulled (an editable draft; the task is locked
 * for everyone else until it is pushed or the pull is cancelled) or cloned (a read-only copy of
 * a public version), and the tasks they created and never pushed. There is no merge: the pull
 * lock makes sure only one person changes a task at a time.
 */
export class TaskService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly folders: FolderService,
    private readonly audit: AuditService,
  ) {}

  /** Checks a push may happen (the task's tests); set by the test service. */
  private pushCheck: ((taskId: number, commands: Command[], actor: AuthUser) => Promise<void>) | null = null;

  onPush(check: (taskId: number, commands: Command[], actor: AuthUser) => Promise<void>): void {
    this.pushCheck = check;
  }

  /** The commands of the task in a workspace, as runs get them, with the public version number. */
  async commandsFor(id: number, actor: AuthUser, workspace: TaskWorkspace): Promise<{ commands: Command[]; versionNumber: number | null; requirePassingTests: boolean }> {
    const task = await this.getOrThrow(id, actor);
    if (workspace === 'local') {
      const copy = task.localCopies[0];
      if (!copy) throw AppError.badRequest('This task is not in your local workspace. Pull or clone it first.');
      return { commands: localCopyCommands(copy), versionNumber: null, requirePassingTests: task.requirePassingTests };
    }
    if (!task.currentVersion) throw AppError.badRequest('This task has not been pushed yet');
    return { commands: parseStoredCommands(task.currentVersion), versionNumber: task.currentVersion.versionNumber, requirePassingTests: task.requirePassingTests };
  }

  async list(query: ListTasksInput, actor: AuthUser): Promise<TaskSummaryDto[]> {
    const workspace: Prisma.TaskWhereInput =
      query.workspace === 'public'
        ? { currentVersionId: { not: null } }
        : query.workspace === 'local'
          ? { localCopies: { some: { userId: actor.id } } }
          : {};
    const filters: Prisma.TaskWhereInput[] = [visibleWhere(actor.id), workspace];
    if (query.folderId === 'root') filters.push({ folderId: null });
    else if (query.folderId !== undefined) filters.push({ folderId: query.folderId });
    if (query.search) filters.push({ OR: [{ name: { contains: query.search } }, { description: { contains: query.search } }] });
    const tasks = await this.prisma.task.findMany({ where: { AND: filters }, include: taskInclude(actor.id), orderBy: { name: 'asc' } });
    return tasks.map(toSummary);
  }

  /** The task as seen in a workspace; by default the user's local copy when there is one. */
  async get(id: number, actor: AuthUser, workspace?: TaskWorkspace): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    const copy = task.localCopies[0];
    const shown = workspace ?? (copy ? 'local' : 'public');
    let commands: Command[];
    if (shown === 'local') {
      if (!copy) throw AppError.notFound('This task is not in your local workspace. Pull or clone it first.');
      commands = localCopyCommands(copy);
    } else {
      if (!task.currentVersion) throw AppError.notFound('This task has not been pushed yet');
      commands = parseStoredCommands(task.currentVersion);
    }
    return {
      ...toSummary(task),
      workspace: shown,
      commands,
      dslText: shown === 'public' && task.currentVersion ? storedDslText(task.currentVersion) : serializeDsl(commands),
      ...declaredInterface(commands),
    };
  }

  /** New tasks start in the creator's local workspace, pulled; the first push makes them public. */
  async create(input: CreateTaskRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    if (input.folderId) await this.folders.getOrThrow(input.folderId);
    await this.assertNameFree(input.name, input.folderId ?? null);
    const task = await this.prisma.task.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        folderId: input.folderId ?? null,
        createdById: actor.id,
        pulledById: actor.id,
        pulledAt: new Date(),
        localCopies: { create: { userId: actor.id, kind: 'pull', commandsJson: '[]', syntaxVersion: TASK_SYNTAX_VERSION, modified: true } },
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
    return this.get(task.id, actor, 'local');
  }

  async update(id: number, input: UpdateTaskRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    if (input.folderId) await this.folders.getOrThrow(input.folderId);
    // Names are unique within a folder: check the new name and/or the folder it moves to.
    const name = input.name ?? task.name;
    const folderId = input.folderId !== undefined ? input.folderId : task.folderId;
    if (name !== task.name || folderId !== task.folderId) await this.assertNameFree(name, folderId, id);

    const performance = input.performance ?? {};
    if (performance.businessUnitId) {
      const unit = await this.prisma.businessUnit.findFirst({ where: { id: performance.businessUnitId, isActive: true } });
      if (!unit) throw AppError.notFound('Business unit not found');
    }
    await this.prisma.task.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.folderId !== undefined ? { folderId: input.folderId } : {}),
        ...(performance.measurePerformance !== undefined ? { measurePerformance: performance.measurePerformance } : {}),
        ...(performance.businessUnitId !== undefined ? { businessUnitId: performance.businessUnitId } : {}),
        ...(performance.unitCount !== undefined ? { unitCount: performance.unitCount } : {}),
        ...(performance.humanSeconds !== undefined ? { humanSeconds: performance.humanSeconds } : {}),
        ...(input.healingPolicy !== undefined ? { healingPolicy: input.healingPolicy } : {}),
        ...(input.requirePassingTests !== undefined ? { requirePassingTests: input.requirePassingTests } : {}),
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
    return this.get(id, actor);
  }

  /**
   * Deletes a task with all its versions and local copies. Tasks with execution history or
   * schedules cannot be deleted, nor tasks someone else has pulled.
   */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const task = await this.getOrThrow(id, actor);
    if (task.pulledById !== null && task.pulledById !== actor.id) {
      throw AppError.conflict(`${task.pulledBy?.username ?? 'Another user'} has pulled this task. It can be deleted after the pull is cancelled or the lock released.`);
    }
    const [executions, schedules] = await Promise.all([
      this.prisma.execution.count({ where: { taskId: id, ...(task.currentVersionId === null ? { isLocal: false } : {}) } }),
      this.prisma.schedule.count({ where: { taskId: id } }),
    ]);
    if (executions > 0 || schedules > 0) {
      throw AppError.conflict('This task has execution history or schedules and cannot be deleted');
    }
    await this.prisma.$transaction((tx) => this.deleteTask(tx, id));
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskDelete,
      entityType: 'Task',
      entityId: id,
      details: { name: task.name },
      ipAddress,
    });
  }

  // ─── Local workspace ────────────────────────────────────────────────

  /** Saves the editor contents to the user's pulled copy; no version is created. */
  async saveDraft(id: number, commands: Command[], actor: AuthUser): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    const copy = this.pulledCopyOrThrow(task, actor);
    assertValid(commands, 'saving');
    await this.prisma.taskLocalCopy.update({
      where: { id: copy.id },
      data: {
        commandsJson: JSON.stringify(withCanonicalLineNumbers(commands)),
        syntaxVersion: TASK_SYNTAX_VERSION,
        modified: copy.version === null || serializeDsl(commands) !== serializeDsl(parseStoredCommands(copy.version)),
      },
    });
    return this.get(id, actor, 'local');
  }

  /**
   * Publishes the pulled copy as the next public version. By default the local copy is
   * released (the lock with it); `keepPulled` keeps working on it.
   */
  async push(id: number, input: PushInput, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    const copy = this.pulledCopyOrThrow(task, actor);
    const commands = localCopyCommands(copy);
    if (task.currentVersion && !copy.modified) {
      throw AppError.badRequest(`Nothing to push: your local copy is the same as version ${task.currentVersion.versionNumber}`);
    }
    assertValid(commands, 'pushing');
    await this.pushCheck?.(id, commands, actor);
    const versionNumber = await this.prisma.$transaction(async (tx) => {
      const version = await this.createVersion(tx, task, commands, input.notes ?? null, actor);
      if (input.keepPulled) {
        await tx.taskLocalCopy.update({ where: { id: copy.id }, data: { versionId: version.id, modified: false } });
      } else {
        await this.releasePull(tx, id, actor.id);
      }
      return version.versionNumber;
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskVersionCreate,
      entityType: 'Task',
      entityId: id,
      details: { versionNumber, push: true, keepPulled: input.keepPulled },
      ipAddress,
    });
    return this.get(id, actor, input.keepPulled ? 'local' : 'public');
  }

  /**
   * Publishes the given commands directly as the next version (the API's save, kept for
   * clients that do not use the local workspace). Refused while someone else has the task
   * pulled; the user's own pulled copy follows the new version.
   */
  async saveVersion(id: number, input: SaveTaskVersionRequest, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    const currentNumber = task.currentVersion?.versionNumber ?? null;
    if (currentNumber !== input.baseVersionNumber) {
      throw AppError.conflict(`This task was saved by someone else (now version ${currentNumber}). Reload to get the latest version.`);
    }
    if (task.pulledById !== null && task.pulledById !== actor.id) {
      throw AppError.conflict(`${task.pulledBy?.username ?? 'Another user'} has pulled this task: only they can change it until it is pushed`);
    }
    assertValid(input.commands, 'saving');
    const commands = withCanonicalLineNumbers(input.commands);
    const versionNumber = await this.prisma.$transaction(async (tx) => {
      const version = await this.createVersion(tx, task, commands, input.notes ?? null, actor);
      const copy = task.localCopies[0];
      if (copy?.kind === 'pull') {
        await tx.taskLocalCopy.update({
          where: { id: copy.id },
          data: { versionId: version.id, commandsJson: JSON.stringify(commands), syntaxVersion: TASK_SYNTAX_VERSION, modified: false },
        });
      }
      return version.versionNumber;
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskVersionCreate,
      entityType: 'Task',
      entityId: id,
      details: { versionNumber },
      ipAddress,
    });
    return this.get(id, actor);
  }

  /**
   * Copies the public version to the user's local workspace for editing and locks the task for
   * everyone else. Advanced: tasks it calls are pulled or cloned with it, all or nothing.
   */
  async pull(id: number, input: PullInput, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    if (!task.currentVersion) throw AppError.badRequest('This task has not been pushed yet');
    const wanted = input.dependencies.filter((dependency) => dependency.mode !== 'skip' && dependency.taskId !== id);
    if (wanted.length > 0) {
      const known = new Set((await this.dependencies(id, actor)).map((dependency) => dependency.taskId));
      const unknown = wanted.find((dependency) => !known.has(dependency.taskId));
      if (unknown) throw AppError.badRequest(`Task ${unknown.taskId} is not called by this task`);
    }

    await this.prisma.$transaction(async (tx) => {
      await this.pullOne(tx, id, actor);
      for (const dependency of wanted) {
        if (dependency.mode === 'pull') await this.pullOne(tx, dependency.taskId, actor);
        else await this.cloneOne(tx, dependency.taskId, actor, { skipPulled: true });
      }
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskPull,
      entityType: 'Task',
      entityId: id,
      details: {
        versionNumber: task.currentVersion.versionNumber,
        ...(wanted.length > 0 ? { dependencies: wanted.map((dependency) => ({ taskId: dependency.taskId, mode: dependency.mode })) } : {}),
      },
      ipAddress,
    });
    return this.get(id, actor, 'local');
  }

  /** A read-only copy of the current public version in the user's local workspace (again: refreshed). */
  async clone(id: number, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    await this.prisma.$transaction((tx) => this.cloneOne(tx, id, actor, { skipPulled: false }));
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskClone,
      entityType: 'Task',
      entityId: id,
      details: { versionNumber: task.currentVersion?.versionNumber ?? null },
      ipAddress,
    });
    return this.get(id, actor, 'local');
  }

  async removeClone(id: number, actor: AuthUser): Promise<void> {
    const task = await this.getOrThrow(id, actor);
    const copy = task.localCopies[0];
    if (copy?.kind !== 'clone') throw AppError.badRequest('This task is not cloned in your local workspace');
    await this.prisma.taskLocalCopy.delete({ where: { id: copy.id } });
  }

  /**
   * Discards the user's pulled copy and unlocks the task. A task that was never pushed exists
   * only there, so it is deleted (with its local test runs).
   */
  async cancelPull(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const task = await this.getOrThrow(id, actor);
    this.pulledCopyOrThrow(task, actor);
    if (task.currentVersionId === null) {
      const schedules = await this.prisma.schedule.count({ where: { taskId: id } });
      if (schedules > 0) throw AppError.conflict('This task has schedules and cannot be removed');
      await this.prisma.$transaction(async (tx) => {
        await tx.execution.deleteMany({ where: { taskId: id, isLocal: true } });
        await this.deleteTask(tx, id);
      });
    } else {
      await this.prisma.$transaction((tx) => this.releasePull(tx, id, actor.id));
    }
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskCancelPull,
      entityType: 'Task',
      entityId: id,
      details: { name: task.name, ...(task.currentVersionId === null ? { deleted: true } : {}) },
      ipAddress,
    });
  }

  /** Admins: unlocks a task someone pulled (e.g. who left), discarding their local changes. */
  async releaseLock(id: number, actor: AuthUser, ipAddress: string): Promise<TaskDetailDto> {
    const task = await this.getOrThrow(id, actor);
    if (task.pulledById === null) throw AppError.badRequest('This task is not pulled');
    if (task.currentVersionId === null) throw AppError.conflict('This task was never pushed: it exists only in its creator\'s local workspace');
    const holder = task.pulledBy?.username ?? null;
    await this.prisma.$transaction((tx) => this.releasePull(tx, id, task.pulledById!));
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskLockRelease,
      entityType: 'Task',
      entityId: id,
      details: { name: task.name, pulledBy: holder },
      ipAddress,
    });
    return this.get(id, actor, 'public');
  }

  /** Tasks the public version calls through runtask, directly or through each other. */
  async dependencies(id: number, actor: AuthUser): Promise<TaskDependencyDto[]> {
    const root = await this.getOrThrow(id, actor);
    if (!root.currentVersion) return [];
    const [tasks, folders] = await Promise.all([
      this.prisma.task.findMany({ where: { isActive: true, currentVersionId: { not: null } }, include: taskInclude(actor.id) }),
      this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } }),
    ]);
    const found = new Map<number, { task: TaskWithRelations; direct: boolean }>();
    const pending: { task: TaskWithRelations; direct: boolean }[] = [];
    const visit = (caller: TaskWithRelations, direct: boolean) => {
      if (!caller.currentVersion) return;
      for (const name of calledTaskNames(parseStoredCommands(caller.currentVersion))) {
        const result = resolveTaskReference(name, caller.folderId, tasks, folders);
        if ('error' in result || result.task.id === id || found.has(result.task.id)) continue;
        const entry = { task: result.task, direct };
        found.set(result.task.id, entry);
        pending.push(entry);
      }
    };
    visit(root, true);
    while (pending.length > 0) visit(pending.shift()!.task, false);
    return [...found.values()].map(({ task, direct }) => ({
      taskId: task.id,
      name: task.name,
      path: taskReferenceFor(task, tasks, folders),
      versionNumber: task.currentVersion?.versionNumber ?? null,
      pulledBy: task.pulledBy?.username ?? null,
      local: toLocalDto(task.localCopies[0]),
      direct,
    }));
  }

  // ─── Versions ───────────────────────────────────────────────────────

  async listVersions(id: number, actor: AuthUser): Promise<TaskVersionSummaryDto[]> {
    await this.getOrThrow(id, actor);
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

  async getVersion(id: number, versionNumber: number, actor: AuthUser): Promise<TaskVersionDto> {
    await this.getOrThrow(id, actor);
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

  // ─── Helpers ────────────────────────────────────────────────────────

  private async createVersion(tx: Tx, task: TaskWithRelations, commands: Command[], notes: string | null, actor: AuthUser) {
    const version = await tx.taskVersion.create({
      data: {
        taskId: task.id,
        versionNumber: (task.currentVersion?.versionNumber ?? 0) + 1,
        commandsJson: JSON.stringify(commands),
        dslText: serializeDsl(commands),
        syntaxVersion: TASK_SYNTAX_VERSION,
        notes,
        createdById: actor.id,
      },
    });
    await tx.task.update({ where: { id: task.id }, data: { currentVersionId: version.id } });
    await this.syncDeclarations(tx, task.id, commands);
    return version;
  }

  /** Locks the task for the user and puts its current version in their local workspace. */
  private async pullOne(tx: Tx, taskId: number, actor: AuthUser): Promise<void> {
    const task = await tx.task.findFirst({
      where: { id: taskId, isActive: true },
      include: { currentVersion: true, pulledBy: { select: { username: true } } },
    });
    if (!task?.currentVersion) throw AppError.badRequest(`Task ${task?.name ?? taskId} has not been pushed yet`);
    if (task.pulledById === actor.id) return;
    // Conditional update: two users pulling at the same moment cannot both get the lock.
    const locked = await tx.task.updateMany({ where: { id: taskId, pulledById: null }, data: { pulledById: actor.id, pulledAt: new Date() } });
    if (locked.count === 0) throw AppError.conflict(`'${task.name}' is pulled by ${task.pulledBy?.username ?? 'another user'}`);
    const draft = {
      kind: 'pull',
      versionId: task.currentVersion.id,
      commandsJson: JSON.stringify(parseStoredCommands(task.currentVersion)),
      syntaxVersion: TASK_SYNTAX_VERSION,
      modified: false,
    };
    // A clone of the task becomes the pulled copy.
    await tx.taskLocalCopy.upsert({
      where: { taskId_userId: { taskId, userId: actor.id } },
      create: { taskId, userId: actor.id, ...draft },
      update: draft,
    });
  }

  private async cloneOne(tx: Tx, taskId: number, actor: AuthUser, options: { skipPulled: boolean }): Promise<void> {
    const task = await tx.task.findFirst({ where: { id: taskId, isActive: true }, select: { name: true, currentVersionId: true, pulledById: true } });
    if (!task?.currentVersionId) throw AppError.badRequest(`Task ${task?.name ?? taskId} has not been pushed yet`);
    if (task.pulledById === actor.id) {
      if (options.skipPulled) return;
      throw AppError.conflict('You have pulled this task: your local copy is already the editable one');
    }
    const clone = { kind: 'clone', versionId: task.currentVersionId, commandsJson: null, modified: false };
    await tx.taskLocalCopy.upsert({
      where: { taskId_userId: { taskId, userId: actor.id } },
      create: { taskId, userId: actor.id, ...clone },
      update: clone,
    });
  }

  private async releasePull(tx: Tx, taskId: number, userId: number): Promise<void> {
    await tx.taskLocalCopy.deleteMany({ where: { taskId, userId, kind: 'pull' } });
    await tx.task.updateMany({ where: { id: taskId, pulledById: userId }, data: { pulledById: null, pulledAt: null } });
  }

  private async deleteTask(tx: Tx, id: number): Promise<void> {
    // Local copies point at versions: remove them, and the current version reference, before
    // the versions are cascade-deleted.
    await tx.taskLocalCopy.deleteMany({ where: { taskId: id } });
    await tx.task.update({ where: { id }, data: { currentVersionId: null } });
    await tx.task.delete({ where: { id } });
  }

  private pulledCopyOrThrow(task: TaskWithRelations, actor: AuthUser): LocalCopyWithVersion {
    const copy = task.localCopies[0];
    if (copy?.kind === 'pull' && task.pulledById === actor.id) return copy;
    if (task.pulledById !== null && task.pulledById !== actor.id) {
      throw AppError.conflict(`${task.pulledBy?.username ?? 'Another user'} has pulled this task: only they can change it until it is pushed`);
    }
    throw AppError.badRequest('Pull the task before changing it');
  }

  /** Keeps TaskInput/TaskOutput in sync with the `input`/`output` declarations of the public version. */
  private async syncDeclarations(tx: Tx, taskId: number, commands: Command[]): Promise<void> {
    const { inputs, outputs } = declaredInterface(commands);
    await tx.taskInput.deleteMany({ where: { taskId } });
    await tx.taskOutput.deleteMany({ where: { taskId } });
    if (inputs.length > 0) {
      await tx.taskInput.createMany({
        data: inputs.map((input, index) => ({
          taskId,
          name: input.name,
          variableType: input.type,
          defaultValue: input.defaultValue,
          isRequired: input.isRequired,
          sortOrder: index,
        })),
      });
    }
    if (outputs.length > 0) {
      await tx.taskOutput.createMany({
        data: outputs.map((output, index) => ({ taskId, name: output.name, variableType: output.type, sortOrder: index })),
      });
    }
  }

  /** Public tasks, and tasks in the user's own local workspace; others' unpushed tasks do not exist for them. */
  private async getOrThrow(id: number, actor: AuthUser): Promise<TaskWithRelations> {
    const task = await this.prisma.task.findFirst({ where: { AND: [{ id }, visibleWhere(actor.id)] }, include: taskInclude(actor.id) });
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

