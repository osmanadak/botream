import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateScheduleRequest, UpdateScheduleRequest } from '@botream/shared';
import { scheduleService } from '@/services/scheduleService';

const schedulesKey = ['schedules'] as const;

/** Refreshed every 15 s so last/next run columns stay current while the page is open. */
export function useSchedules() {
  return useQuery({ queryKey: [...schedulesKey, 'list'], queryFn: scheduleService.list, refetchInterval: 15_000 });
}

export function useSchedulerStatus() {
  return useQuery({ queryKey: [...schedulesKey, 'status'], queryFn: scheduleService.status, refetchInterval: 30_000 });
}

export function useScheduleMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: schedulesKey });
  return {
    create: useMutation({ mutationFn: (request: CreateScheduleRequest) => scheduleService.create(request), onSuccess: refresh }),
    update: useMutation({
      mutationFn: ({ id, request }: { id: number; request: UpdateScheduleRequest }) => scheduleService.update(id, request),
      onSuccess: refresh,
    }),
    remove: useMutation({ mutationFn: (id: number) => scheduleService.remove(id), onSuccess: refresh }),
    // The trigger runs in the background; refresh shortly after to show its outcome.
    runNow: useMutation({
      mutationFn: (id: number) => scheduleService.runNow(id),
      onSuccess: () => setTimeout(() => void refresh(), 1500),
    }),
  };
}
