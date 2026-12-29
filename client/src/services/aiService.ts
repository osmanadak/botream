import {
  exploreSessionSchema,
  generateTaskResponseSchema,
  refineRecordingResponseSchema,
  type ExploreAnswer,
  type ExploreSessionDto,
  type GenerateTaskRequest,
  type GenerateTaskResponse,
  type RefineRecordingRequest,
  type RefineRecordingResponse,
  type StartExploreRequest,
} from '@botream/shared';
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
  /** Starts an exploration: the model drives a browser on the agent; poll it with getExplore. */
  async startExplore(request: StartExploreRequest): Promise<ExploreSessionDto> {
    const { data } = await httpClient.post<unknown>('/ai/explore', request, { timeout: 0 });
    return exploreSessionSchema.parse(data);
  },
  async getExplore(id: string): Promise<ExploreSessionDto> {
    const { data } = await httpClient.get<unknown>(`/ai/explore/${id}`);
    return exploreSessionSchema.parse(data);
  },
  async answerExplore(id: string, answer: ExploreAnswer): Promise<ExploreSessionDto> {
    const { data } = await httpClient.post<unknown>(`/ai/explore/${id}/answer`, answer);
    return exploreSessionSchema.parse(data);
  },
  async stopExplore(id: string): Promise<ExploreSessionDto> {
    const { data } = await httpClient.post<unknown>(`/ai/explore/${id}/stop`);
    return exploreSessionSchema.parse(data);
  },
};