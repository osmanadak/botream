import {
  addWorkItemResultListSchema,
  paginatedWorkItemsSchema,
  workItemDtoSchema,
  workQueueDtoSchema,
  workQueueListSchema,
  type AddWorkItem,
  type AddWorkItemResult,
  type CreateWorkQueueRequest,
  type ListWorkItemsQuery,
  type PaginatedWorkItems,
  type UpdateWorkQueueRequest,
  type WorkItemDto,
  type WorkQueueDto,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const queueService = {
  async list(): Promise<WorkQueueDto[]> {
    const { data } = await httpClient.get<unknown>('/queues');
    return workQueueListSchema.parse(data);
  },
  async create(request: CreateWorkQueueRequest): Promise<WorkQueueDto> {
    const { data } = await httpClient.post<unknown>('/queues', request);
    return workQueueDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateWorkQueueRequest): Promise<WorkQueueDto> {
    const { data } = await httpClient.put<unknown>(`/queues/${id}`, request);
    return workQueueDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/queues/${id}`);
  },
  async items(id: number, query: ListWorkItemsQuery = {}): Promise<PaginatedWorkItems> {
    const { data } = await httpClient.get<unknown>(`/queues/${id}/items`, { params: query });
    return paginatedWorkItemsSchema.parse(data);
  },
  async addItems(id: number, items: AddWorkItem[]): Promise<AddWorkItemResult[]> {
    const { data } = await httpClient.post<unknown>(`/queues/${id}/items`, items);
    return addWorkItemResultListSchema.parse(data);
  },
  async retryItem(id: number, itemId: string): Promise<WorkItemDto> {
    const { data } = await httpClient.post<unknown>(`/queues/${id}/items/${itemId}/retry`);
    return workItemDtoSchema.parse(data);
  },
  async removeItem(id: number, itemId: string): Promise<void> {
    await httpClient.delete(`/queues/${id}/items/${itemId}`);
  },
};
