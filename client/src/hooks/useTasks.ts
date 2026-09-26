import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateFolderRequest,
  CreateTaskRequest,
  ListTasksQuery,
  SaveTaskVersionRequest,
  UpdateFolderRequest,
  UpdateTaskRequest,
} from '@task1/shared';
import { folderService, taskService } from '@/services/taskService';

export const taskKeys = {
  all: ['tasks'] as const,
  list: (query: ListTasksQuery) => ['tasks', 'list', query] as const,
  detail: (id: number) => ['tasks', 'detail', id] as const,
  versions: (id: number) => ['tasks', 'versions', id] as const,
  folders: ['folders'] as const,
};

export function useFolders() {
  return useQuery({ queryKey: taskKeys.folders, queryFn: folderService.list });
}

export function useTaskList(query: ListTasksQuery) {
  return useQuery({ queryKey: taskKeys.list(query), queryFn: () => taskService.list(query) });
}

export function useTask(id: number) {
  // Editors own their state after loading; never refetch behind the user's back.
  return useQuery({ queryKey: taskKeys.detail(id), queryFn: () => taskService.get(id), staleTime: Infinity });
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

export function useFolderMutations() {
  const queryClient = useQueryClient();
  const invalidate = () => queryClient.invalidateQueries({ queryKey: taskKeys.folders });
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
  // Folder task counts change with task create/move/delete.
  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: taskKeys.all }),
      queryClient.invalidateQueries({ queryKey: taskKeys.folders }),
    ]);
  return {
    create: useMutation({ mutationFn: (request: CreateTaskRequest) => taskService.create(request), onSuccess: invalidate }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateTaskRequest }) => taskService.update(id, request),
      onSuccess: invalidate,
    }),
    remove: useMutation({ mutationFn: (id: number) => taskService.remove(id), onSuccess: invalidate }),
    saveVersion: useMutation({
      mutationFn: ({ id, request }: { id: number; request: SaveTaskVersionRequest }) => taskService.saveVersion(id, request),
      onSuccess: (task) => {
        queryClient.setQueryData(taskKeys.detail(task.id), task);
        void queryClient.invalidateQueries({ queryKey: ['tasks', 'list'] });
        void queryClient.invalidateQueries({ queryKey: taskKeys.versions(task.id) });
      },
    }),
  };
}
