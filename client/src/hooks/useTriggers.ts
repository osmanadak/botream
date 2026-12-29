import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateTriggerRequest, UpdateTriggerRequest } from '@botream/shared';
import { triggerService } from '@/services/triggerService';

const triggersKey = ['triggers'] as const;

/** Triggers with their last event; refreshed every 10 s while the page is open (events change them). */
export function useTriggers() {
  return useQuery({ queryKey: triggersKey, queryFn: triggerService.list, refetchInterval: 10_000 });
}

export function useTriggerMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: triggersKey });
  return {
    create: useMutation({ mutationFn: (request: CreateTriggerRequest) => triggerService.create(request), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: UpdateTriggerRequest }) => triggerService.update(id, request), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => triggerService.remove(id), onSuccess: refresh }),
    renewToken: useMutation({ mutationFn: (id: number) => triggerService.renewToken(id), onSuccess: refresh }),
  };
}
