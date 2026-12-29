import {
  analyzeDsl,
  folderPathOf,
  packageTaskPath,
  readTaskPackage,
  resolvePackageReference,
  resolveTaskReference,
  rewriteTaskReferences,
  serializeDsl,
  TASK_SYNTAX_VERSION,
  TaskPackageError,
  withCanonicalLineNumbers,
  writeTaskPackage,
  type Command,
  type ImportConflictMode,
  type PackageTask,
  type ReferenceFolder,
  type TaskImportResult,
} from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { FolderService } from './folder-service.js';
import { localCopyCommands, parseStoredCommands, visibleWhere } from './task-service.js';

/** A task as the export sees it: the public version, or the user's own copy of a task never pushed. */
interface ExportedTask {
  id: number;
  name: string;
  description: string | null;
  folderId: number | null;
  commands: Command[];
}

/** A package task planned for import: where it goes and under which name. */
interface PlannedTask {
  source: PackageTask;
  commands: Command[];
  /** Full folder path in Botream ("" for the top level). */
  folderPath: string;
  name: string;
  renamedFrom: string | null;
}

/** Every static task name a command tree calls (runtask, stoptask, pausetask, resumetask). */
function calledNames(commands: readonly Command[]): string[] {
  const names: string[] = [];
  rewriteTaskReferences(commands, (name) => {
    names.push(name);
    return null;
  });
  return names;
}

/**
 * Export and import of tasks as task packages (ZIP of DSL text, see @botream/shared task-package).
 * Imported tasks land in the importing user's local workspace, pulled and never pushed: they
 * are checked and pushed like any new task.
 */
export class TaskPackageService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly folders: FolderService,
    private readonly audit: AuditService,
  ) {}

  /** The package of the given tasks and folders' tasks (with subfolders), with the tasks they call when `dependencies`. */
  async export(input: { taskIds: number[]; folderIds: number[]; dependencies: boolean }, actor: AuthUser, ipAddress: string): Promise<{ fileName: string; bytes: Uint8Array }> {
    if (input.taskIds.length === 0 && input.folderIds.length === 0) throw AppError.badRequest('Choose the tasks or folders to export');
    const [rows, folders] = await Promise.all([
      this.prisma.task.findMany({
        where: visibleWhere(actor.id),
        include: { currentVersion: true, localCopies: { where: { userId: actor.id }, include: { version: true } } },
        orderBy: { name: 'asc' },
      }),
      this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } }),
    ]);
    const tasks = new Map<number, ExportedTask>();
    for (const row of rows) {
      const copy = row.localCopies[0];
      const commands = row.currentVersion ? parseStoredCommands(row.currentVersion) : copy ? localCopyCommands(copy) : null;
      if (commands) tasks.set(row.id, { id: row.id, name: row.name, description: row.description, folderId: row.folderId, commands });
    }
    const all = [...tasks.values()];

    const chosen = new Set<number>();
    for (const id of input.taskIds) {
      if (!tasks.has(id)) throw AppError.notFound(`Task ${id} not found`);
      chosen.add(id);
    }
    for (const folderId of input.folderIds) {
      await this.folders.getOrThrow(folderId);
      const inside = new Set(this.descendants(folderId, folders));
      for (const task of all) if (task.folderId !== null && inside.has(task.folderId)) chosen.add(task.id);
    }
    // The tasks they call, through each other too.
    if (input.dependencies) {
      const pending = [...chosen];
      while (pending.length > 0) {
        const caller = tasks.get(pending.pop()!)!;
        for (const name of calledNames(caller.commands)) {
          const result = resolveTaskReference(name, caller.folderId, all, folders);
          if ('task' in result && !chosen.has(result.task.id)) {
            chosen.add(result.task.id);
            pending.push(result.task.id);
          }
        }
      }
    }
    if (chosen.size === 0) throw AppError.badRequest('There are no tasks to export there');

    // Names of tasks in the package become package paths, so the import can point them at the new tasks.
    const packageTasks = [...chosen].map((id): PackageTask => {
      const task = tasks.get(id)!;
      const commands = rewriteTaskReferences(task.commands, (name) => {
        const result = resolveTaskReference(name, task.folderId, all, folders);
        return 'task' in result && chosen.has(result.task.id) ? packageTaskPath({ folder: folderPathOf(folders, result.task.folderId), name: result.task.name }) : null;
      });
      return { folder: folderPathOf(folders, task.folderId), name: task.name, description: task.description, dslText: serializeDsl(commands) };
    });
    const bytes = writeTaskPackage({ source: 'Botream', tasks: packageTasks });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskExport,
      entityType: 'Task',
      details: { count: packageTasks.length, tasks: packageTasks.slice(0, 100).map(packageTaskPath) },
      ipAddress,
    });
    const single = packageTasks.length === 1 ? packageTasks[0]!.name.replace(/[^\p{L}\p{N}._-]+/gu, '-') : 'tasks';
    return { fileName: `botream-${single}-${new Date().toISOString().slice(0, 10)}.zip`, bytes };
  }

  /** Imports a package under `folderId` (or the top level) into the user's local workspace. */
  async import(bytes: Uint8Array, options: { folderId?: number; conflict: ImportConflictMode }, actor: AuthUser, ipAddress: string): Promise<TaskImportResult> {
    let pkg;
    try {
      pkg = readTaskPackage(bytes);
    } catch (error) {
      if (error instanceof TaskPackageError) throw AppError.badRequest(error.message);
      throw error;
    }
    if (pkg.tasks.length === 0) throw AppError.badRequest('The package has no tasks');
    const target = options.folderId ? await this.folders.getOrThrow(options.folderId) : null;
    const folders = await this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } });
    const basePath = target ? folderPathOf(folders, target.id) : '';
    const result: TaskImportResult = { imported: [], skipped: [], failed: [], unresolved: [] };

    // Check every task first: one with errors is not imported.
    const valid: { source: PackageTask; commands: Command[] }[] = [];
    for (const source of pkg.tasks) {
      const parsed = analyzeDsl(source.dslText);
      const errors = parsed.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
      if (errors.length > 0) {
        result.failed.push({ path: packageTaskPath(source), errors: errors.slice(0, 20).map((error) => `Line ${error.line}: ${error.message}`) });
      } else {
        valid.push({ source, commands: parsed.commands });
      }
    }

    // Where each one goes, and its name there (names are unique within a folder).
    const existing = await this.prisma.task.findMany({ select: { id: true, name: true, folderId: true, isActive: true } });
    const taken = new Set(existing.map((task) => `${folderPathOf(folders, task.folderId).toLowerCase()}/${task.name.toLowerCase()}`));
    const planned: PlannedTask[] = [];
    for (const { source, commands } of valid) {
      const folderPath = [basePath, source.folder].filter(Boolean).join('/');
      const key = (name: string) => `${folderPath.toLowerCase()}/${name.toLowerCase()}`;
      let name = source.name;
      if (taken.has(key(name))) {
        if (options.conflict === 'skip') {
          result.skipped.push({ path: packageTaskPath(source), reason: `A task named '${name}' already exists in ${folderPath || 'the top level'}` });
          continue;
        }
        for (let n = 2; taken.has(key(name)); n++) name = `${source.name} (${n})`;
      }
      taken.add(key(name));
      planned.push({ source, commands, folderPath, name, renamedFrom: name === source.name ? null : source.name });
    }

    // Names of package tasks point at the imported tasks by full path; others must exist in Botream.
    const sources = planned.map((task) => task.source);
    for (const task of planned) {
      task.commands = rewriteTaskReferences(task.commands, (reference) => {
        const callee = resolvePackageReference(reference, task.source, sources);
        if (callee) {
          const target = planned.find((candidate) => candidate.source === callee)!;
          return packageTaskPath({ folder: target.folderPath, name: target.name });
        }
        // Skipped package tasks keep their place: the one already there is called.
        const skipped = resolvePackageReference(reference, task.source, pkg.tasks);
        if (skipped) return packageTaskPath({ folder: [basePath, skipped.folder].filter(Boolean).join('/'), name: skipped.name });
        if ('error' in resolveTaskReference(reference, null, existing.filter((candidate) => candidate.isActive), folders)) result.unresolved.push({ path: packageTaskPath({ folder: task.folderPath, name: task.name }), reference });
        return null;
      });
    }

    await this.prisma.$transaction(
      async (tx) => {
        const known: ReferenceFolder[] = [...folders];
        const folderId = async (path: string): Promise<number | null> => {
          let parent: number | null = null;
          for (const part of path.split('/').filter(Boolean)) {
            const found = known.find((folder) => folder.parentFolderId === parent && folder.name.toLowerCase() === part.toLowerCase());
            if (found) {
              parent = found.id;
              continue;
            }
            const created: ReferenceFolder = await tx.taskFolder.create({ data: { name: part, parentFolderId: parent, createdById: actor.id } });
            known.push({ id: created.id, name: created.name, parentFolderId: created.parentFolderId });
            parent = created.id;
          }
          return parent;
        };
        for (const task of planned) {
          const created = await tx.task.create({
            data: {
              name: task.name,
              description: task.source.description,
              folderId: await folderId(task.folderPath),
              createdById: actor.id,
              pulledById: actor.id,
              pulledAt: new Date(),
              localCopies: {
                create: { userId: actor.id, kind: 'pull', commandsJson: JSON.stringify(withCanonicalLineNumbers(task.commands)), syntaxVersion: TASK_SYNTAX_VERSION, modified: true },
              },
            },
          });
          result.imported.push({ taskId: created.id, path: packageTaskPath({ folder: task.folderPath, name: task.name }), renamedFrom: task.renamedFrom });
        }
      },
      { timeout: 120_000 },
    );

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.taskImport,
      entityType: 'Task',
      details: {
        source: pkg.source,
        folder: basePath || null,
        imported: result.imported.length,
        skipped: result.skipped.length,
        failed: result.failed.length,
        tasks: result.imported.slice(0, 100).map((task) => task.path),
      },
      ipAddress,
    });
    return result;
  }

  /** The folder and all folders below it. */
  private descendants(folderId: number, folders: readonly ReferenceFolder[]): number[] {
    const ids = [folderId];
    for (let i = 0; i < ids.length; i++) for (const folder of folders) if (folder.parentFolderId === ids[i]) ids.push(folder.id);
    return ids;
  }
}

