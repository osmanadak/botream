import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Command,
  CreateFolderRequest,
  CreateTaskRequest,
  ListTasksQuery,
  PullTaskRequest,
  PushTaskRequest,
  TaskDetailDto,
  TaskWorkspace,
  UpdateFolderRequest,
  UpdateTaskRequest,
} from '@botream/shared';
import { folderService, taskService } from '@/services/taskService';

export const taskKeys = {
  all: ['tasks'] as const,
  list: (query: ListTasksQuery) => ['tasks', 'list', query] as const,
  detail: (id: number, workspace?: TaskWorkspace) => ['tasks', 'detail', id, workspace ?? 'default'] as const,
  versions: (id: number) => ['tasks', 'versions', id] as const,
  dependencies: (id: number) => ['tasks', 'dependencies', id] as const,
  folders: (workspace?: TaskWorkspace) => ['folders', workspace ?? 'all'] as const,
};

export function useFolders(workspace?: TaskWorkspace) {
  return useQuery({ queryKey: taskKeys.folders(workspace), queryFn: () => folderService.list(workspace) });
}

export function useTaskList(query: ListTasksQuery) {
  return useQuery({ queryKey: taskKeys.list(query), queryFn: () => taskService.list(query) });
}

export function useTask(id: number, workspace?: TaskWorkspace) {
  // Editors own their state after loading; never refetch behind the user's back.
  return useQuery({ queryKey: taskKeys.detail(id, workspace), queryFn: () => taskService.get(id, workspace), staleTime: Infinity });
}

/** A task's declared inputs/outputs (for runtask mappings); refreshed so recent saves show up. */
export function useTaskInterface(id: number | undefined) {
  return useQuery({
    queryKey: ['tasks', 'interface', id],
    queryFn: () => taskService.get(id!),
    enabled: id !== undefined,
    staleTime: 30_000,
    select: (task) => ({ inputs: task.inputs, outputs: task.outputs }),
  });
}

export function useTaskVersions(id: number, enabled: boolean) {
  return useQuery({ queryKey: taskKeys.versions(id), queryFn: () => taskService.listVersions(id), enabled });
}

export function useTaskDependencies(id: number, enabled: boolean) {
  return useQuery({ queryKey: taskKeys.dependencies(id), queryFn: () => taskService.dependencies(id), enabled, staleTime: 0 });
}

export function useFolderMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['folders'] });
  return {
    create: useMutation({ mutationFn: (request: CreateFolderRequest) => folderService.create(request), onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateFolderRequest }) => folderService.update(id, request),
      onSuccess: invalidate,
    }),
    remove: useMutation({ mutationFn: (id: number) => folderService.remove(id), onSuccess: invalidate }),
  };
}

export function useTaskMutations() {
  const queryClient = useQueryClient();
  // Lists, folder task counts and the open task change with every workspace operation.
  const invalidate = () =>
    Promise.all([queryClient.invalidateQueries({ queryKey: taskKeys.all }), queryClient.invalidateQueries({ queryKey: ['folders'] })]);
  return {
    create: useMutation({ mutationFn: (request: CreateTaskRequest) => taskService.create(request), onSuccess: invalidate }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: UpdateTaskRequest }) => taskService.update(id, request), onSuccess: invalidate }),
    remove: useMutation({ mutationFn: (id: number) => taskService.remove(id), onSuccess: invalidate }),
    pull: useMutation({
      mutationFn: ({ id, request }: { id: number; request?: PullTaskRequest }) => taskService.pull(id, request),
      onSuccess: invalidate,
    }),
    push: useMutation({
      mutationFn: ({ id, request }: { id: number; request: PushTaskRequest }) => taskService.push(id, request),
      onSuccess: invalidate,
    }),
    cancelPull: useMutation({ mutationFn: (id: number) => taskService.cancelPull(id), onSuccess: invalidate }),
    clone: useMutation({ mutationFn: (id: number) => taskService.clone(id), onSuccess: invalidate }),
    removeClone: useMutation({ mutationFn: (id: number) => taskService.removeClone(id), onSuccess: invalidate }),
    releaseLock: useMutation({ mutationFn: (id: number) => taskService.releaseLock(id), onSuccess: invalidate }),
    /** Saving keeps the editor's state: only the cached task and the lists are refreshed. */
    saveDraft: useMutation({
      mutationFn: ({ id, commands }: { id: number; commands: Command[] }) => taskService.saveDraft(id, commands),
      onSuccess: (task: TaskDetailDto) => {
        queryClient.setQueryData(taskKeys.detail(task.id, 'local'), task);
        void queryClient.invalidateQueries({ queryKey: ['tasks', 'list'] });
        void queryClient.invalidateQueries({ queryKey: ['tasks', 'interface', task.id] });
      },
    }),
  };
}
