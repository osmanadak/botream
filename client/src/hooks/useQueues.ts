import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddWorkItem, CreateWorkQueueRequest, ListWorkItemsQuery, UpdateWorkQueueRequest } from '@botream/shared';
import { queueService } from '@/services/queueService';

const queuesKey = ['queues'] as const;

/** Queues with their item counts; refreshed every 10 s while a page shows them (robots change them). */
export function useQueues(enabled = true) {
  return useQuery({ queryKey: [...queuesKey, 'list'], queryFn: queueService.list, enabled, refetchInterval: enabled ? 10_000 : false });
}

export function useWorkItems(queueId: number | null, query: ListWorkItemsQuery) {
  return useQuery({
    queryKey: [...queuesKey, 'items', queueId, query],
    queryFn: () => queueService.items(queueId!, query),
    enabled: queueId !== null,
    placeholderData: keepPreviousData,
    refetchInterval: 5_000,
  });
}

export function useQueueMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: queuesKey });
  return {
    create: useMutation({ mutationFn: (request: CreateWorkQueueRequest) => queueService.create(request), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: UpdateWorkQueueRequest }) => queueService.update(id, request), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => queueService.remove(id), onSuccess: refresh }),
    addItems: useMutation({ mutationFn: ({ id, items }: { id: number; items: AddWorkItem[] }) => queueService.addItems(id, items), onSuccess: refresh }),
    retryItem: useMutation({ mutationFn: ({ id, itemId }: { id: number; itemId: string }) => queueService.retryItem(id, itemId), onSuccess: refresh }),
    removeItem: useMutation({ mutationFn: ({ id, itemId }: { id: number; itemId: string }) => queueService.removeItem(id, itemId), onSuccess: refresh }),
  };
}
