import {
  folderDtoSchema,
  folderListSchema,
  taskDetailDtoSchema,
  taskListSchema,
  taskVersionDtoSchema,
  taskVersionListSchema,
  type CreateFolderRequest,
  type CreateTaskRequest,
  type FolderDto,
  type ListTasksQuery,
  type SaveTaskVersionRequest,
  type TaskDetailDto,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
  type UpdateFolderRequest,
  type UpdateTaskRequest,
} from '@task1/shared';
import { httpClient } from './httpClient';

export const folderService = {
  async list(): Promise<FolderDto[]> {
    const { data } = await httpClient.get<unknown>('/folders');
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
  async get(id: number): Promise<TaskDetailDto> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}`);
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
  async saveVersion(id: number, request: SaveTaskVersionRequest): Promise<TaskDetailDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${id}/versions`, request);
    return taskDetailDtoSchema.parse(data);
  },
  async listVersions(id: number): Promise<TaskVersionSummaryDto[]> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/versions`);
    return taskVersionListSchema.parse(data);
  },
  async getVersion(id: number, versionNumber: number): Promise<TaskVersionDto> {
    const { data } = await httpClient.get<unknown>(`/tasks/${id}/versions/${versionNumber}`);
    return taskVersionDtoSchema.parse(data);
  },
};
