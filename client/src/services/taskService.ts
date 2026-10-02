import {
  folderDtoSchema,
  folderListSchema,
  taskDependencyListSchema,
  taskDetailDtoSchema,
  taskListSchema,
  taskVersionDtoSchema,
  taskVersionListSchema,
  type Command,
  type CreateFolderRequest,
  type CreateTaskRequest,
  type FolderDto,
  type ListTasksQuery,
  type PullTaskRequest,
  type PushTaskRequest,
  type TaskDependencyDto,
  type TaskDetailDto,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
  type TaskWorkspace,
  type UpdateFolderRequest,
  type UpdateTaskRequest,
} from '@task1/shared';
import { httpClient } from './httpClient';

export const folderService = {
  /** Task counts include the tasks of `workspace` (both when omitted). */
  async list(workspace?: TaskWorkspace): Promise<FolderDto[]> {
    const { data } = await httpClient.get<unknown>('/folders', { params: workspace ? { workspace } : {} });
    return folderListSchema.parse(data);
  },
  async create(request: CreateFolderRequest): Promise<FolderDto> {
    const { data } = await httpClient.post<unknown>('/folders', request);
    return folderDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateFolderRequest): Promise<FolderDto> {
    const { data } = await httpClient.put<unknown>(`/folders/${id}`, request);
    return folderDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/folders/${id}`);
  },
};

export const taskService = {
  async list(query: ListTasksQuery = {}): Promise<TaskSummaryDto[]> {
    const { data } = await httpClient.get<unknown>('/tasks', { params: query });
    return taskListSchema.parse(data);
  },
  /** Without a workspace: the local copy when there is one, else the public version. */
  async get(id: number, workspace?: TaskWorkspace): Promise<TaskDetailDto> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}`, { params: workspace ? { workspace } : {} });
    return taskDetailDtoSchema.parse(data);
  },
  async create(request: CreateTaskRequest): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>('/tasks', request);
    return taskDetailDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateTaskRequest): Promise<TaskDetailDto> {
    const { data } = await httpClient.put<unknown>(`/tasks/${id}`, request);
    return taskDetailDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/tasks/${id}`);
  },
  async listVersions(id: number): Promise<TaskVersionSummaryDto[]> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/versions`);
    return taskVersionListSchema.parse(data);
  },
  async getVersion(id: number, versionNumber: number): Promise<TaskVersionDto> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/versions/${versionNumber}`);
    return taskVersionDtoSchema.parse(data);
  },

  // ─── Local workspace ────────────────────────────────────────────────

  async dependencies(id: number): Promise<TaskDependencyDto[]> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/dependencies`);
    return taskDependencyListSchema.parse(data);
  },
  async pull(id: number, request: PullTaskRequest = {}): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/pull`, request);
    return taskDetailDtoSchema.parse(data);
  },
  async saveDraft(id: number, commands: Command[]): Promise<TaskDetailDto> {
    const { data } = await httpClient.put<unknown>(`/tasks/${id}/draft`, { commands });
    return taskDetailDtoSchema.parse(data);
  },
  async push(id: number, request: PushTaskRequest): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/push`, request);
    return taskDetailDtoSchema.parse(data);
  },
  async cancelPull(id: number): Promise<void> {
    await httpClient.post(`/tasks/${id}/cancel-pull`);
  },
  async clone(id: number): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/clone`);
    return taskDetailDtoSchema.parse(data);
  },
  async removeClone(id: number): Promise<void> {
    await httpClient.delete(`/tasks/${id}/clone`);
  },
  async releaseLock(id: number): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/release-lock`);
    return taskDetailDtoSchema.parse(data);
  },
};
