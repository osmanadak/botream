/**
 * The task package: a ZIP of tasks as DSL text, one file per task, that the web app exports and
 * imports.
 *
 *   botream-package.json            the manifest (format, source, the tasks with their folders)
 *   tasks/<folder path>/<name>.txt   one task's DSL text
 *   anything else                kept with the package, not imported
 *
 * Folder paths are relative to the package: importing puts them under the folder chosen there.
 * `runtask` (and stoptask/pausetask/resumetask) names of tasks in the package are written as
 * package paths (`Finance/Import`, `/Main` for a task without a folder); import points them at the
 * tasks it created (see {@link rewriteTaskReferences}).
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { z } from 'zod';
import { findReferences } from '../dsl/references.js';
import { folderNameSchema, taskNameSchema } from '../schemas/task-schemas.js';
import type { Command } from '../types/commands.js';

export const TASK_PACKAGE_FORMAT = 'botream-task-package';
export const TASK_PACKAGE_VERSION = 1;
export const TASK_PACKAGE_MANIFEST = 'botream-package.json';

/** Limits that keep a hostile or broken package from exhausting the server. */
export const TASK_PACKAGE_LIMITS = { tasks: 5000, fileBytes: 10 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 } as const;

const packageFolderSchema = z
  .string()
  .trim()
  .default('')
  .refine((path) => path === '' || path.split('/').every((part) => folderNameSchema.safeParse(part).success), 'Folder path has an invalid folder name');

export const taskPackageManifestSchema = z.object({
  format: z.literal(TASK_PACKAGE_FORMAT),
  formatVersion: z.number().int().min(1),
  createdAt: z.string(),
  /** What made the package: "Botream". */
  source: z.string().max(200),
  tasks: z
    .array(
      z.object({
        file: z.string().min(1).max(1000),
        /** "Finance/Invoices"; "" for a task outside folders. */
        folder: packageFolderSchema,
        name: taskNameSchema,
        description: z.string().max(1000).nullable().optional(),
      }),
    )
    .max(TASK_PACKAGE_LIMITS.tasks),
});
export type TaskPackageManifest = z.infer<typeof taskPackageManifestSchema>;

export interface PackageTask {
  /** "Finance/Invoices"; "" for a task outside folders. */
  folder: string;
  name: string;
  description: string | null;
  dslText: string;
}

export interface TaskPackage {
  source: string;
  createdAt: string;
  tasks: PackageTask[];
}

export class TaskPackageError extends Error {}

/** `Finance/Invoices/Import`, or `/Import` for a task outside folders (the `runtask` path form). */
export function packageTaskPath(task: Pick<PackageTask, 'folder' | 'name'>): string {
  return `${task.folder}/${task.name}`;
}

const pathKey = (task: Pick<PackageTask, 'folder' | 'name'>) => packageTaskPath(task).toLowerCase();

/** The ZIP of the tasks; `files` adds other files (paths with `/`) next to them. */
export function writeTaskPackage(input: { source: string; tasks: readonly PackageTask[]; files?: Readonly<Record<string, Uint8Array | string>>; createdAt?: Date }): Uint8Array {
  const seen = new Set<string>();
  const entries: Zippable = {};
  const manifestTasks: TaskPackageManifest['tasks'] = [];
  for (const task of input.tasks) {
    const key = pathKey(task);
    if (seen.has(key)) throw new TaskPackageError(`The package has two tasks at ${packageTaskPath(task)}`);
    seen.add(key);
    const file = `tasks/${task.folder ? `${task.folder}/` : ''}${task.name}.txt`;
    entries[file] = strToU8(task.dslText);
    manifestTasks.push({ file, folder: task.folder, name: task.name, description: task.description });
  }
  for (const [path, content] of Object.entries(input.files ?? {})) {
    if (path === TASK_PACKAGE_MANIFEST || path in entries) throw new TaskPackageError(`${path} is a reserved package path`);
    entries[path] = typeof content === 'string' ? strToU8(content) : content;
  }
  const manifest: TaskPackageManifest = {
    format: TASK_PACKAGE_FORMAT,
    formatVersion: TASK_PACKAGE_VERSION,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    source: input.source,
    tasks: manifestTasks,
  };
  entries[TASK_PACKAGE_MANIFEST] = strToU8(JSON.stringify(manifest, null, 2));
  return zipSync(entries, { level: 6 });
}

/** The tasks of a package; a {@link TaskPackageError} says what is wrong with one that cannot be read. */
export function readTaskPackage(bytes: Uint8Array): TaskPackage {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      // Only the manifest and the task files are unpacked, within the size limits.
      filter: (file) => {
        if (file.name !== TASK_PACKAGE_MANIFEST && !(file.name.startsWith('tasks/') && file.name.endsWith('.txt'))) return false;
        total += file.originalSize;
        if (file.originalSize > TASK_PACKAGE_LIMITS.fileBytes || total > TASK_PACKAGE_LIMITS.totalBytes) {
          throw new TaskPackageError(`The package is too large (${file.name})`);
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof TaskPackageError) throw error;
    throw new TaskPackageError('The file is not a ZIP package');
  }
  const manifestBytes = files[TASK_PACKAGE_MANIFEST];
  if (!manifestBytes) throw new TaskPackageError(`The package has no ${TASK_PACKAGE_MANIFEST}: it was not made by Botream`);
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new TaskPackageError(`${TASK_PACKAGE_MANIFEST} is not valid JSON`);
  }
  const parsed = taskPackageManifestSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new TaskPackageError(`${TASK_PACKAGE_MANIFEST} is not valid: ${issue ? `${issue.path.join('.')}: ${issue.message}` : 'unknown problem'}`);
  }
  const manifest = parsed.data;
  if (manifest.formatVersion > TASK_PACKAGE_VERSION) {
    throw new TaskPackageError(`The package is format version ${manifest.formatVersion}; this Botream reads up to ${TASK_PACKAGE_VERSION}. Update Botream to import it.`);
  }
  const seen = new Set<string>();
  const tasks = manifest.tasks.map((entry): PackageTask => {
    const content = files[entry.file];
    if (!content) throw new TaskPackageError(`The package lists ${entry.file}, but the file is missing`);
    const task = { folder: entry.folder, name: entry.name, description: entry.description ?? null, dslText: strFromU8(content).replace(/^\uFEFF/, '') };
    if (seen.has(pathKey(task))) throw new TaskPackageError(`The package has two tasks at ${packageTaskPath(task)}`);
    seen.add(pathKey(task));
    return task;
  });
  return { source: manifest.source, createdAt: manifest.createdAt, tasks };
}

/** Commands whose `--name` names a task. */
export const TASK_NAME_COMMANDS: readonly string[] = ['runtask', 'stoptask', 'pausetask', 'resumetask'];

/**
 * The commands with every static task name (`runtask --name` and the like; names built from
 * variables are left alone) replaced by what `rewrite` returns for it; null keeps the name.
 */
export function rewriteTaskReferences(commands: readonly Command[], rewrite: (name: string) => string | null): Command[] {
  const map = (list: readonly Command[]): Command[] =>
    list.map((command) => {
      const name = command.params.name;
      const replaced = TASK_NAME_COMMANDS.includes(command.type) && name && findReferences(name).length === 0 ? rewrite(name) : null;
      return {
        ...command,
        ...(replaced !== null && replaced !== name ? { params: { ...command.params, name: replaced } } : {}),
        ...(command.body ? { body: map(command.body) } : {}),
        ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: map(clause.body) })) } : {}),
      };
    });
  return map(commands);
}

/**
 * The package task a task name refers to, called from `caller`: a package path
 * (`Finance/Import`, `/Main`), or a name (the one in the caller's folder, else the only one).
 */
export function resolvePackageReference<T extends Pick<PackageTask, 'folder' | 'name'>>(reference: string, caller: Pick<PackageTask, 'folder'>, tasks: readonly T[]): T | null {
  const text = reference.trim();
  const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
  const slash = text.lastIndexOf('/');
  if (slash >= 0) {
    const name = text.slice(slash + 1).trim();
    const folder = text
      .slice(0, slash)
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean)
      .join('/');
    return tasks.find((task) => same(task.name, name) && same(task.folder, folder)) ?? null;
  }
  const namesakes = tasks.filter((task) => same(task.name, text));
  if (namesakes.length === 1) return namesakes[0]!;
  return namesakes.find((task) => same(task.folder, caller.folder)) ?? null;
}
