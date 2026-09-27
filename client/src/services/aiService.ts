import { generateTaskResponseSchema, type GenerateTaskRequest, type GenerateTaskResponse } from '@task1/shared';
import { httpClient } from './httpClient';

export const aiService = {
  /**
   * No client-side timeout: the server limits each model call (Settings → AI → Timeout) and
   * the user can cancel, which aborts the request.
   */
  async generateTask(request: GenerateTaskRequest, signal?: AbortSignal): Promise<GenerateTaskResponse> {
    const { data } = await httpClient.post<unknown>('/ai/generate-task', request, { timeout: 0, signal });
    return generateTaskResponseSchema.parse(data);
  },
};
