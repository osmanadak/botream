import {
  agentListSchema,
  dashboardStatsSchema,
  executionDtoSchema,
  executionFailureDtoSchema,
  failureAnalysisSchema,
  paginatedExecutionsSchema,
  executionLogListSchema,
  type AgentDto,
  type DashboardStats,
  type PaginatedExecutions,
  type ExecutionDto,
  type ExecutionFailureDto,
  type ExecutionLogDto,
  type FailureAnalysis,
  type ListExecutionsQuery,
  type StartExecutionRequest,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const executionService = {
  async listAgents(): Promise<AgentDto[]> {
    const { data } = await httpClient.get<unknown>('/agents');
    return agentListSchema.parse(data);
  },
  async start(request: StartExecutionRequest): Promise<ExecutionDto> {
    const { data } = await httpClient.post<unknown>('/executions', request);
    return executionDtoSchema.parse(data);
  },
  async list(query: ListExecutionsQuery = {}): Promise<PaginatedExecutions> {
    const { data } = await httpClient.get<unknown>('/executions', { params: query });
    return paginatedExecutionsSchema.parse(data);
  },
  async dashboard(days = 14): Promise<DashboardStats> {
    const { data } = await httpClient.get<unknown>('/dashboard/stats', { params: { days } });
    return dashboardStatsSchema.parse(data);
  },
  async get(id: string): Promise<ExecutionDto> {
    const { data } = await httpClient.get<unknown>(`/executions/${id}`);
    return executionDtoSchema.parse(data);
  },
  async logs(id: string): Promise<ExecutionLogDto[]> {
    const { data } = await httpClient.get<unknown>(`/executions/${id}/logs`);
    return executionLogListSchema.parse(data);
  },
  async cancel(id: string): Promise<ExecutionDto> {
    const { data } = await httpClient.post<unknown>(`/executions/${id}/cancel`);
    return executionDtoSchema.parse(data);
  },
  /** Pauses the run before its next command; Resume (or the agent's progress window) lets it go on. */
  async pause(id: string): Promise<ExecutionDto> {
    const { data } = await httpClient.post<unknown>(`/executions/${id}/pause`);
    return executionDtoSchema.parse(data);
  },
  async resume(id: string): Promise<ExecutionDto> {
    const { data } = await httpClient.post<unknown>(`/executions/${id}/resume`);
    return executionDtoSchema.parse(data);
  },
  /** Why a run failed; null when the agent sent no details. */
  async failure(id: string): Promise<ExecutionFailureDto | null> {
    const { data } = await httpClient.get<unknown>(`/executions/${id}/failure`);
    return executionFailureDtoSchema.nullable().parse(data);
  },
  /** The screen picture of a failed run as an object URL (revoke it when done). */
  async failureScreenshotUrl(id: string): Promise<string> {
    const { data } = await httpClient.get<Blob>(`/executions/${id}/failure/screenshot`, { responseType: 'blob' });
    return URL.createObjectURL(data);
  },
  /** Asks the AI model why the run failed (in the given language); no client-side timeout, the server limits the call. */
  async analyzeFailure(id: string, language: string): Promise<FailureAnalysis> {
    const { data } = await httpClient.post<unknown>(`/executions/${id}/failure/analysis`, { language }, { timeout: 0 });
    return failureAnalysisSchema.parse(data);
  },
};
