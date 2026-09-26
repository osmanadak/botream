import {
  agentListSchema,
  dashboardStatsSchema,
  executionDtoSchema,
  paginatedExecutionsSchema,
  executionLogListSchema,
  type AgentDto,
  type DashboardStats,
  type PaginatedExecutions,
  type ExecutionDto,
  type ExecutionLogDto,
  type ListExecutionsQuery,
  type StartExecutionRequest,
} from '@task1/shared';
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
};
