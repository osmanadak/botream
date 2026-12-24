import { z } from 'zod';
import { commandSchema } from './command-schemas.js';
import { taskPerformanceSettingsSchema } from './performance-schemas.js';
import { HEALING_POLICIES } from './healing-schemas.js';

// ─── Folders ──────────────────────────────────────────────────────────

export const folderNameSchema = z
  .string()
  .trim()
  .min(1, 'Folder name is required')
  .max(255)
  .refine((name) => !/[\\/]/.test(name), 'Folder name cannot contain / or \\');

export const folderDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  parentFolderId: z.number().int().nullable(),
  /** Tasks directly in this folder. */
  taskCount: z.number().int(),
  /** Direct subfolders. A folder can be deleted only when both counts are 0. */
  subFolderCount: z.number().int(),
  createdAt: z.string(),
});
export type FolderDto = z.infer<typeof folderDtoSchema>;
export const folderListSchema = z.array(folderDtoSchema);

export const createFolderRequestSchema = z.object({
  name: folderNameSchema,
  parentFolderId: z.number().int().positive().nullable().default(null),
});
export type CreateFolderRequest = z.input<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z.object({
  name: folderNameSchema.optional(),
  parentFolderId: z.number().int().positive().nullable().optional(),
});
export type UpdateFolderRequest = z.infer<typeof updateFolderRequestSchema>;

// ─── Tasks ────────────────────────────────────────────────────────────

export const taskNameSchema = z
  .string()
  .trim()
  .min(1, 'Task name is required')
  .max(255)
  .regex(/^[^\\/:*?"<>|]+$/, 'Task name cannot contain \\ / : * ? " < > |');
const taskDescription = z.string().trim().max(1000);

/**
 * Where a task is looked at. Public: the pushed versions everyone runs (schedules, the task
 * list). Local: the user's own copy, pulled (editable, the task is locked for others) or
 * cloned (a read-only copy of a public version).
 */
export const TASK_WORKSPACES = ['public', 'local'] as const;
export type TaskWorkspace = (typeof TASK_WORKSPACES)[number];

export const LOCAL_COPY_KINDS = ['pull', 'clone'] as const;
export type LocalCopyKind = (typeof LOCAL_COPY_KINDS)[number];

/** The user's local copy of a task. */
export const localCopyDtoSchema = z.object({
  kind: z.enum(LOCAL_COPY_KINDS),
  /** Public version the copy was pulled or cloned from; null for a task never pushed. */
  baseVersionNumber: z.number().int().nullable(),
  /** Pulled copies: the draft differs from the version it was pulled from (or was never pushed). */
  modified: z.boolean(),
  updatedAt: z.string(),
});
export type LocalCopyDto = z.infer<typeof localCopyDtoSchema>;

/** The longest run time a task may set: 7 days. */
export const MAX_RUN_MINUTES = 7 * 24 * 60;

export const taskSummaryDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  folderId: z.number().int().nullable(),
  /** Current public version number; null while the task was never pushed. */
  versionNumber: z.number().int().nullable(),
  /** Who has pulled the task (it is locked for everyone else), or null. */
  pulledBy: z.string().nullable(),
  /** The requesting user's local copy, or null. */
  local: localCopyDtoSchema.nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Performance measurement of the task's runs (see performance-schemas). */
  performance: taskPerformanceSettingsSchema.extend({ businessUnitName: z.string().nullable() }),
  /** What self-healing may do in this task's runs; null: the system setting (Settings → Self-healing). */
  healingPolicy: z.enum(HEALING_POLICIES).nullable(),
  /** A run still going after this many minutes is stopped and fails; null: no limit. */
  maxRunMinutes: z.number().int().nullable(),
});
export type TaskSummaryDto = z.infer<typeof taskSummaryDtoSchema>;
export const taskListSchema = z.array(taskSummaryDtoSchema);

/** A task input as declared by its current version (`input --name ...`). */
export const taskInputDtoSchema = z.object({
  name: z.string(),
  type: z.string(),
  defaultValue: z.string().nullable(),
  isRequired: z.boolean(),
});
export type TaskInputDto = z.infer<typeof taskInputDtoSchema>;

export const taskOutputDtoSchema = z.object({ name: z.string(), type: z.string() });
export type TaskOutputDto = z.infer<typeof taskOutputDtoSchema>;

export const taskDetailDtoSchema = taskSummaryDtoSchema.extend({
  /** What `commands` holds: the public version, or the user's local copy. */
  workspace: z.enum(TASK_WORKSPACES),
  commands: z.array(commandSchema),
  dslText: z.string(),
  /** Interface used by `runtask` callers to map inputs and outputs. */
  inputs: z.array(taskInputDtoSchema),
  outputs: z.array(taskOutputDtoSchema),
});
export type TaskDetailDto = z.infer<typeof taskDetailDtoSchema>;

export const listTasksQuerySchema = z.object({
  /** Numeric folder id, or `root` for tasks outside any folder. Omit for all tasks. */
  folderId: z.union([z.literal('root'), z.coerce.number().int().positive()]).optional(),
  search: z.string().trim().max(100).optional(),
  /** Public: pushed tasks. Local: the user's copies. Omitted: both (pickers, e.g. runtask). */
  workspace: z.enum(TASK_WORKSPACES).optional(),
});
export type ListTasksQuery = z.input<typeof listTasksQuerySchema>;

export const getTaskQuerySchema = z.object({
  /** Omitted: the user's local copy when there is one, else the public version. */
  workspace: z.enum(TASK_WORKSPACES).optional(),
});
export type GetTaskQuery = z.input<typeof getTaskQuerySchema>;

export const listFoldersQuerySchema = z.object({
  /** Which tasks the folders' task counts include (all by default). */
  workspace: z.enum(TASK_WORKSPACES).optional(),
});
export type ListFoldersQuery = z.input<typeof listFoldersQuerySchema>;

export const createTaskRequestSchema = z.object({
  name: taskNameSchema,
  description: taskDescription.nullable().optional(),
  folderId: z.number().int().positive().nullable().optional(),
});
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

export const updateTaskRequestSchema = z.object({
  name: taskNameSchema.optional(),
  description: taskDescription.nullable().optional(),
  folderId: z.number().int().positive().nullable().optional(),
  performance: taskPerformanceSettingsSchema.partial().optional(),
  healingPolicy: z.enum(HEALING_POLICIES).nullable().optional(),
  /** 1 minute to 7 days; null removes the limit. */
  maxRunMinutes: z.number().int().min(1).max(MAX_RUN_MINUTES).nullable().optional(),
});
export type UpdateTaskRequest = z.infer<typeof updateTaskRequestSchema>;

// ─── Versions ─────────────────────────────────────────────────────────

export const saveTaskVersionRequestSchema = z.object({
  commands: z.array(commandSchema),
  notes: z.string().trim().max(1000).nullable().optional(),
  /** Version the editor started from; the save is rejected if someone saved in between. */
  baseVersionNumber: z.number().int().positive().nullable(),
});
export type SaveTaskVersionRequest = z.infer<typeof saveTaskVersionRequestSchema>;

export const taskVersionSummaryDtoSchema = z.object({
  versionNumber: z.number().int(),
  notes: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type TaskVersionSummaryDto = z.infer<typeof taskVersionSummaryDtoSchema>;
export const taskVersionListSchema = z.array(taskVersionSummaryDtoSchema);

export const taskVersionDtoSchema = taskVersionSummaryDtoSchema.extend({
  commands: z.array(commandSchema),
  dslText: z.string(),
});
export type TaskVersionDto = z.infer<typeof taskVersionDtoSchema>;

// ─── Public / local workspaces ────────────────────────────────────────

/** Saves the editor contents to the user's pulled copy (no version is created). */
export const saveDraftRequestSchema = z.object({
  commands: z.array(commandSchema),
});
export type SaveDraftRequest = z.infer<typeof saveDraftRequestSchema>;

export const pushTaskRequestSchema = z.object({
  notes: z.string().trim().max(1000).nullable().optional(),
  /** Keep the task pulled (and locked) after pushing; by default the local copy is released. */
  keepPulled: z.boolean().default(false),
});
export type PushTaskRequest = z.input<typeof pushTaskRequestSchema>;

/** What to do with a task the pulled one calls through runtask. */
export const DEPENDENCY_MODES = ['pull', 'clone', 'skip'] as const;
export type DependencyMode = (typeof DEPENDENCY_MODES)[number];

export const pullTaskRequestSchema = z.object({
  /** Advanced: tasks called through runtask to pull or clone along with this one. */
  dependencies: z
    .array(z.object({ taskId: z.number().int().positive(), mode: z.enum(DEPENDENCY_MODES) }))
    .max(500)
    .default([]),
});
export type PullTaskRequest = z.input<typeof pullTaskRequestSchema>;

/** A task reachable through runtask from the public version of another one. */
export const taskDependencyDtoSchema = z.object({
  taskId: z.number().int(),
  name: z.string(),
  /** Folder path and name, as runtask refers to it. */
  path: z.string(),
  versionNumber: z.number().int().nullable(),
  pulledBy: z.string().nullable(),
  local: localCopyDtoSchema.nullable(),
  /** Called directly by the task (else through another dependency). */
  direct: z.boolean(),
});
export type TaskDependencyDto = z.infer<typeof taskDependencyDtoSchema>;
export const taskDependencyListSchema = z.array(taskDependencyDtoSchema);

// ─── Export / import (task packages, see task-package/task-package.ts) ─

/** Exports the given tasks and the folders' tasks (with subfolders), optionally with the tasks they call. */
export const exportTasksQuerySchema = z.object({
  taskIds: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map(Number) : []))
    .pipe(z.array(z.number().int().positive()).max(5000)),
  folderIds: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map(Number) : []))
    .pipe(z.array(z.number().int().positive()).max(500)),
  dependencies: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
});
export type ExportTasksQuery = z.input<typeof exportTasksQuerySchema>;

/** A task whose name is already taken in its folder: imported under a new name ("Import (2)") or skipped. */
export const IMPORT_CONFLICT_MODES = ['rename', 'skip'] as const;
export type ImportConflictMode = (typeof IMPORT_CONFLICT_MODES)[number];

export const importTasksQuerySchema = z.object({
  /** Folder the package's folders go under; none: the top level. */
  folderId: z.coerce.number().int().positive().optional(),
  conflict: z.enum(IMPORT_CONFLICT_MODES).default('rename'),
});
export type ImportTasksQuery = z.input<typeof importTasksQuerySchema>;

export const taskImportResultSchema = z.object({
  /** Imported into the user's local workspace, not pushed. */
  imported: z.array(z.object({ taskId: z.number().int(), path: z.string(), renamedFrom: z.string().nullable() })),
  skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
  /** Not imported: the text has errors. */
  failed: z.array(z.object({ path: z.string(), errors: z.array(z.string()) })),
  /** Task names called that are neither in the package nor in Botream. */
  unresolved: z.array(z.object({ path: z.string(), reference: z.string() })),
});
export type TaskImportResult = z.infer<typeof taskImportResultSchema>;
