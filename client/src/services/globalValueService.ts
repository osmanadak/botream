import {
  globalValueDtoSchema,
  globalValueListSchema,
  type CreateGlobalValueRequest,
  type GlobalValueDto,
  type UpdateGlobalValueRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const globalValueService = {
  async list(): Promise<GlobalValueDto[]> {
    const { data } = await httpClient.get<unknown>('/global-values');
    return globalValueListSchema.parse(data);
  },
  async create(request: CreateGlobalValueRequest): Promise<GlobalValueDto> {
    const { data } = await httpClient.post<unknown>('/global-values', request);
    return globalValueDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateGlobalValueRequest): Promise<GlobalValueDto> {
    const { data } = await httpClient.put<unknown>(`/global-values/${id}`, request);
    return globalValueDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/global-values/${id}`);
  },
};
