import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MONITOR_EVENTS, type CompleteHumanTaskRequest } from '@botream/shared';
import { humanTaskService } from '@/services/humanTaskService';
import { getMonitorSocket } from '@/services/monitorSocket';

const humanTaskKey = ['human-tasks'] as const;

/** Human tasks of the Inbox; refreshed when a task is created, completed or goes away. */
export function useHumanTasks(view: 'open' | 'done') {
  const queryClient = useQueryClient();
  useEffect(() => {
    const socket = getMonitorSocket();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: humanTaskKey });
    socket.on(MONITOR_EVENTS.humanTasks, refresh);
    return () => {
      socket.off(MONITOR_EVENTS.humanTasks, refresh);
    };
  }, [queryClient]);
  // Polled too: tasks also expire by time.
  return useQuery({ queryKey: [...humanTaskKey, view], queryFn: () => humanTaskService.list(view), refetchInterval: 30_000 });
}

export function useHumanTaskAttachment(id: number | null) {
  return useQuery({ queryKey: [...humanTaskKey, 'attachment', id], queryFn: () => humanTaskService.attachment(id!), enabled: id !== null, staleTime: Infinity });
}

export function useCompleteHumanTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, request }: { id: number; request: CompleteHumanTaskRequest }) => humanTaskService.complete(id, request),
    onSettled: () => queryClient.invalidateQueries({ queryKey: humanTaskKey }),
  });
}
