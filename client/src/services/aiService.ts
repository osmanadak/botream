import {
  generateTaskResponseSchema,
  refineRecordingResponseSchema,
  type GenerateTaskRequest,
  type GenerateTaskResponse,
  type RefineRecordingRequest,
  type RefineRecordingResponse,
} from '@task1/shared';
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
  /** Turns the commands of a recording into a clean task; element locators stay as recorded. */
  async refineRecording(request: RefineRecordingRequest, signal?: AbortSignal): Promise<RefineRecordingResponse> {
    const { data } = await httpClient.post<unknown>('/ai/refine-recording', request, { timeout: 0, signal });
    return refineRecordingResponseSchema.parse(data);
  },
};
