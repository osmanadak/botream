import { healthResponseSchema, type HealthResponse } from '@botream/shared';
import { httpClient } from './httpClient';

export const systemService = {
  async getHealth(): Promise<HealthResponse> {
    const { data } = await httpClient.get<unknown>('/system/health');
    return healthResponseSchema.parse(data);
  },
};
