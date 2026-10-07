import { taskTestDtoSchema, taskTestListSchema, type RunTaskTestsRequest, type SaveTaskTestRequest, type TaskTestDto, type TaskWorkspace } from '@task1/shared';
import { httpClient } from './httpClient';

export const taskTestService = {
  async list(taskId: number, workspace: TaskWorkspace): Promise<TaskTestDto[]> {
    const { data } = await httpClient.get<unknown>(`/tasks/${taskId}/tests`, { params: { workspace } });
    return taskTestListSchema.parse(data);
  },
  async create(taskId: number, request: SaveTaskTestRequest): Promise<TaskTestDto> {
    const { data } = await httpClient.post<unknown>(`/tasks/${taskId}/tests`, request);
    return taskTestDtoSchema.parse(data);
  },
  async update(taskId: number, testId: number, request: SaveTaskTestRequest): Promise<TaskTestDto> {
    const { data } = await httpClient.put<unknown>(`/tasks/${taskId}/tests/${testId}`, request);
    return taskTestDtoSchema.parse(data);
  },
  async remove(taskId: number, testId: number): Promise<void> {
    await httpClient.delete(`/tasks/${taskId}/tests/${testId}`);
  },
  /** Starts the tests; they run one after another (the list shows them as they finish). */
  async run(taskId: number, request: RunTaskTestsRequest): Promise<TaskTestDto[]> {
    const { data } = await httpClient.post<unknown>(`/tasks/${taskId}/tests/run`, request);
    return taskTestListSchema.parse(data);
  },
};
