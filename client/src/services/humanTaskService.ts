import { humanTaskDtoSchema, humanTaskListSchema, type CompleteHumanTaskRequest, type HumanTaskDto } from '@botream/shared';
import { httpClient } from './httpClient';

export const humanTaskService = {
  async list(view: 'open' | 'done'): Promise<HumanTaskDto[]> {
    const { data } = await httpClient.get<unknown>('/human-tasks', { params: { view } });
    return humanTaskListSchema.parse(data);
  },
  async get(id: number): Promise<HumanTaskDto> {
    const { data } = await httpClient.get<unknown>(`/human-tasks/${id}`);
    return humanTaskDtoSchema.parse(data);
  },
  /** The file shown next to the form, as a blob (the request carries the access token). */
  async attachment(id: number): Promise<Blob> {
    const { data } = await httpClient.get<Blob>(`/human-tasks/${id}/attachment`, { responseType: 'blob' });
    return data;
  },
  async complete(id: number, request: CompleteHumanTaskRequest): Promise<HumanTaskDto> {
    const { data } = await httpClient.post<unknown>(`/human-tasks/${id}/complete`, request);
    return humanTaskDtoSchema.parse(data);
  },
};
