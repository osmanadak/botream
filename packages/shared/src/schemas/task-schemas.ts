import { z } from 'zod';
import { commandSchema } from './command-schemas.js';

// ─── Folders ──────────────────────────────────────────────────────────

const folderName = z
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
  name: folderName,
  parentFolderId: z.number().int().positive().nullable().default(null),
});
export type CreateFolderRequest = z.input<typeof createFolderRequestSchema>;

export const updateFolderRequestSchema = z.object({
  name: folderName.optional(),
  parentFolderId: z.number().int().positive().nullable().optional(),
});
export type UpdateFolderRequest = z.infer<typeof updateFolderRequestSchema>;

// ─── Tasks ────────────────────────────────────────────────────────────

const taskName = z
  .string()
  .trim()
  .min(1, 'Task name is required')
  .max(255)
  .regex(/^[^\\/:*?"<>|]+$/, 'Task name cannot contain \\ / : * ? " < > |');
const taskDescription = z.string().trim().max(1000);

export const taskSummaryDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  folderId: z.number().int().nullable(),
  /** Current version number; null before the first save. */
  versionNumber: z.number().int().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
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
});
export type ListTasksQuery = z.input<typeof listTasksQuerySchema>;

export const createTaskRequestSchema = z.object({
  name: taskName,
  description: taskDescription.nullable().optional(),
  folderId: z.number().int().positive().nullable().optional(),
});
export type CreateTaskRequest = z.infer<typeof createTaskRequestSchema>;

export const updateTaskRequestSchema = z.object({
  name: taskName.optional(),
  description: taskDescription.nullable().optional(),
  folderId: z.number().int().positive().nullable().optional(),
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
