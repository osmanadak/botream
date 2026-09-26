import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FINISHED_EXECUTION_STATUSES,
  MONITOR_EVENTS,
  type AgentLogPayload,
  type ExecutionDto,
  type ExecutionLogDto,
  type StartExecutionRequest,
} from '@task1/shared';
import { executionService } from '@/services/executionService';
import { getMonitorSocket } from '@/services/monitorSocket';

export const executionKeys = {
  agents: ['agents'] as const,
  detail: (id: string) => ['executions', 'detail', id] as const,
  logs: (id: string) => ['executions', 'logs', id] as const,
};

/** Agents with live status: refetched whenever the server reports a change. */
export function useAgents(enabled = true) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const socket = getMonitorSocket();
    const refresh = () => void queryClient.invalidateQueries({ queryKey: executionKeys.agents });
    socket.on(MONITOR_EVENTS.agents, refresh);
    return () => {
      socket.off(MONITOR_EVENTS.agents, refresh);
    };
  }, [enabled, queryClient]);
  return useQuery({ queryKey: executionKeys.agents, queryFn: executionService.listAgents, enabled });
}

export function useExecutionMutations() {
  return {
    start: useMutation({ mutationFn: (request: StartExecutionRequest) => executionService.start(request) }),
    cancel: useMutation({ mutationFn: (id: string) => executionService.cancel(id) }),
  };
}

let nextLiveLogId = 0;

/** How often the status is re-read while a run is active, in case live updates are missed. */
const STATUS_POLL_MS = 2000;

const STATUS_RANK: Record<ExecutionDto['status'], number> = { Pending: 0, Running: 1, Completed: 2, Failed: 2, Cancelled: 2 };

/** Keeps the more advanced of two views of an execution (updates can arrive out of order). */
function newer(current: ExecutionDto | null, update: ExecutionDto): ExecutionDto {
  return current && STATUS_RANK[current.status] > STATUS_RANK[update.status] ? current : update;
}

/**
 * An execution with its logs, kept live over the monitor socket: the REST snapshot first, then
 * streamed entries and status changes (the subscription is made before the snapshot is loaded,
 * so nothing emitted in between is lost; duplicates are not possible because the snapshot is
 * only taken once).
 */
export function useExecutionMonitor(executionId: string | null) {
  const [execution, setExecution] = useState<ExecutionDto | null>(null);
  const [logs, setLogs] = useState<ExecutionLogDto[]>([]);

  useEffect(() => {
    setExecution(null);
    setLogs([]);
    if (!executionId) return;
    let active = true;
    const socket = getMonitorSocket();
    const pending: ExecutionLogDto[] = [];
    let snapshotLoaded = false;

    const onLog = (payload: AgentLogPayload) => {
      if (payload.executionId !== executionId) return;
      const entries = payload.entries.map<ExecutionLogDto>((entry) => ({
        id: `live-${nextLiveLogId++}`,
        timestamp: entry.timestamp,
        level: entry.level,
        message: entry.message,
        lineNumber: entry.line ?? null,
        commandType: entry.commandType ?? null,
      }));
      if (snapshotLoaded) setLogs((current) => [...current, ...entries]);
      else pending.push(...entries);
    };
    const onStatus = (update: ExecutionDto) => {
      if (update.id === executionId) setExecution((current) => newer(current, update));
    };
    const subscribe = () => void socket.emit(MONITOR_EVENTS.subscribe, executionId);

    socket.on(MONITOR_EVENTS.log, onLog);
    socket.on(MONITOR_EVENTS.status, onStatus);
    socket.on('connect', subscribe);
    if (socket.connected) subscribe();

    void Promise.all([executionService.get(executionId), executionService.logs(executionId)]).then(([snapshot, stored]) => {
      if (!active) return;
      snapshotLoaded = true;
      setExecution((current) => newer(current, snapshot));
      // Live entries that arrived while loading and are not yet in the stored snapshot.
      const storedKeys = new Set(stored.map((log) => `${log.timestamp}|${log.message}`));
      setLogs([...stored, ...pending.filter((log) => !storedKeys.has(`${log.timestamp}|${log.message}`))]);
    });

    // Live updates are the fast path; polling guarantees the end is noticed even when the
    // socket is down or an update was missed.
    let finishedSeen = false;
    const poll = window.setInterval(() => {
      if (finishedSeen) return;
      void executionService.get(executionId).then(
        (latest) => {
          if (!active) return;
          finishedSeen = FINISHED_EXECUTION_STATUSES.includes(latest.status);
          setExecution((current) => newer(current, latest));
        },
        () => undefined,
      );
    }, STATUS_POLL_MS);

    return () => {
      active = false;
      window.clearInterval(poll);
      socket.off(MONITOR_EVENTS.log, onLog);
      socket.off(MONITOR_EVENTS.status, onStatus);
      socket.off('connect', subscribe);
      socket.emit(MONITOR_EVENTS.unsubscribe, executionId);
    };
  }, [executionId]);

  const finished = execution ? FINISHED_EXECUTION_STATUSES.includes(execution.status) : false;
  return { execution, logs, finished };
}
