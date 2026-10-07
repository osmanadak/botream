import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RunTaskTestsRequest, SaveTaskTestRequest, TaskTestDto, TaskWorkspace } from '@task1/shared';
import { taskTestService } from '@/services/taskTestService';

const testsKey = (taskId: number | null, workspace: TaskWorkspace) => ['task-tests', taskId, workspace] as const;

/** A test is still going: its last run is queued or running. */
export const isTestRunning = (test: TaskTestDto) => test.lastRun?.status === 'Queued' || test.lastRun?.status === 'Running';

/** The task's tests with their last run in the workspace; refreshed every second while some run. */
export function useTaskTests(taskId: number | null, workspace: TaskWorkspace, enabled = true) {
  return useQuery({
    queryKey: testsKey(taskId, workspace),
    queryFn: () => taskTestService.list(taskId!, workspace),
    enabled: enabled && taskId !== null,
    refetchInterval: (query) => ((query.state.data ?? []).some(isTestRunning) ? 1000 : false),
  });
}

export function useTaskTestMutations(taskId: number | null, workspace: TaskWorkspace) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['task-tests', taskId] });
  return {
    create: useMutation({ mutationFn: (request: SaveTaskTestRequest) => taskTestService.create(taskId!, request), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: SaveTaskTestRequest }) => taskTestService.update(taskId!, id, request), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => taskTestService.remove(taskId!, id), onSuccess: refresh }),
    run: useMutation({
      mutationFn: (request: Omit<RunTaskTestsRequest, 'workspace'>) => taskTestService.run(taskId!, { ...request, workspace }),
      onSuccess: (tests) => queryClient.setQueryData(testsKey(taskId, workspace), tests),
    }),
  };
}
