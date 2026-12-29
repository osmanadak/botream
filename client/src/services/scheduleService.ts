import { scheduleDtoSchema, scheduleListSchema, type CreateScheduleRequest, type ScheduleDto, type UpdateScheduleRequest } from '@botream/shared';
import { httpClient } from './httpClient';

export const scheduleService = {
  async list(): Promise<ScheduleDto[]> {
    const { data } = await httpClient.get<unknown>('/schedules');
    return scheduleListSchema.parse(data);
  },
  /** `timeZone`: the server's IANA time zone, which schedules run in (missing on older servers). */
  async status(): Promise<{ schedulerAvailable: boolean; timeZone?: string }> {
    const { data } = await httpClient.get<{ schedulerAvailable: boolean; timeZone?: string }>('/schedules/status');
    return data;
  },
  async create(request: CreateScheduleRequest): Promise<ScheduleDto> {
    const { data } = await httpClient.post<unknown>('/schedules', request);
    return scheduleDtoSchema.parse(data);
  },
  async update(id: number, request: UpdateScheduleRequest): Promise<ScheduleDto> {
    const { data } = await httpClient.put<unknown>(`/schedules/${id}`, request);
    return scheduleDtoSchema.parse(data);
  },
  async remove(id: number): Promise<void> {
    await httpClient.delete(`/schedules/${id}`);
  },
  async runNow(id: number): Promise<void> {
    await httpClient.post(`/schedules/${id}/run`);
  },
};
