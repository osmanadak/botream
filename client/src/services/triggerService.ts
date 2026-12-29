import {
  triggerDtoSchema,
  triggerListSchema,
  triggerWithTokenSchema,
  type CreateTriggerRequest,
  type TriggerDto,
  type TriggerWithToken,
  type UpdateTriggerRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const triggerService = {
  async list(): Promise<TriggerDto[]> {
    const { data } = await httpClient.get<unknown>('/triggers');
    return triggerListSchema.parse(data);
  },
  async create(request: CreateTriggerRequest): Promise<TriggerWithToken> {
    const { data } = await httpClient.post<unknown>('/triggers', request);
    return triggerWithTokenSchema.parse(data);
  },
  async update(id: number, request: UpdateTriggerRequest): Promise<TriggerDto> {
    const { data } = await httpClient.put<unknown>(`/triggers/${id}`, request);
    return triggerDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/triggers/${id}`);
  },
  /** A new webhook token (shown once); the old one stops working. */
  async renewToken(id: number): Promise<TriggerWithToken> {
    const { data } = await httpClient.post<unknown>(`/triggers/${id}/token`);
    return triggerWithTokenSchema.parse(data);
  },
};
