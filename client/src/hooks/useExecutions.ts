import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  FINISHED_EXECUTION_STATUSES,
  MONITOR_EVENTS,
  type AgentLogPayload,
  type DebugState,
  type ExecutionDto,
  type ExecutionLogDto,
  type ListExecutionsQuery,
  type StartExecutionRequest,
} from '@botream/shared';
import { executionService } from '@/services/executionService';
import { getMonitorSocket } from '@/services/monitorSocket';
import { toApiError } from '@/utils/apiError';

export const executionKeys = {
  agents: ['agents'] as const,
  lists: ['executions', 'list'] as const,
  list: (query: ListExecutionsQuery) => ['executions', 'list', query] as const,
  dashboard: (days: number) => ['executions', 'dashboard', days] as const,
  detail: (id: string) => ['executions', 'detail', id] as const,
  logs: (id: string) => ['executions', 'logs', id] as const,
  failure: (id: string) => ['executions', 'failure', id] as const,
};

/** Why a failed run failed (line, variables, screen picture); nothing is fetched until `enabled`. */
export function useExecutionFailure(id: string, enabled: boolean) {
  const details = useQuery({
    queryKey: executionKeys.failure(id),
    queryFn: () => executionService.failure(id),
    enabled,
    staleTime: Infinity,
    retry: false,
  });
  const screenshotUrl = useQuery({
    queryKey: [...executionKeys.failure(id), 'screenshot'],
    queryFn: () => executionService.failureScreenshotUrl(id),
    enabled: enabled && details.data?.screenshot !== null && details.data !== undefined,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  });
  return { details: details.data ?? null, isLoading: details.isLoading, screenshotUrl: screenshotUrl.data };
}

/** Asks the AI model why the run failed, in the browser's language; the answer is kept with the failure details. */
export function useAnalyzeFailure(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => executionService.analyzeFailure(id, navigator.language),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: executionKeys.failure(id), exact: true }),
  });
}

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

/**
 * Keeps execution lists, metrics and agent cards live: the server pings on every execution
 * change and the queries refetch, at most once per second.
 */
export function useLiveExecutionUpdates(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const socket = getMonitorSocket();
    let timer: number | undefined;
    const refresh = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void queryClient.invalidateQueries({ queryKey: ['executions'] });
        void queryClient.invalidateQueries({ queryKey: executionKeys.agents });
      }, 1000);
    };
    socket.on(MONITOR_EVENTS.executions, refresh);
    return () => {
      socket.off(MONITOR_EVENTS.executions, refresh);
      window.clearTimeout(timer);
    };
  }, [queryClient]);
}

export function useExecutionList(query: ListExecutionsQuery) {
  return useQuery({ queryKey: executionKeys.list(query), queryFn: () => executionService.list(query), placeholderData: keepPreviousData });
}

export function useDashboardStats(days: number) {
  return useQuery({ queryKey: executionKeys.dashboard(days), queryFn: () => executionService.dashboard(days), refetchInterval: 60_000 });
}

export function useExecutionMutations() {
  return {
    start: useMutation({ mutationFn: (request: StartExecutionRequest) => executionService.start(request) }),
    cancel: useMutation({ mutationFn: (id: string) => executionService.cancel(id) }),
    pause: useMutation({ mutationFn: (id: string) => executionService.pause(id) }),
    resume: useMutation({ mutationFn: (id: string) => executionService.resume(id) }),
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
  const [notFound, setNotFound] = useState(false);
  const [debugState, setDebugState] = useState<DebugState | null>(null);

  useEffect(() => {
    setExecution(null);
    setLogs([]);
    setNotFound(false);
    setDebugState(null);
    if (!executionId) return;
    let active = true;
    const socket = getMonitorSocket();
    const pending: ExecutionLogDto[] = [];
    let snapshotLoaded = false;
    // The same entry can come live and in the stored snapshot (with its time written differently).
    const keyOf = (log: ExecutionLogDto) => `${Date.parse(log.timestamp)}|${log.message}`;
    let storedKeys = new Set<string>();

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
      if (snapshotLoaded) {
        const fresh = entries.filter((log) => !storedKeys.has(keyOf(log)));
        if (fresh.length > 0) setLogs((current) => [...current, ...fresh]);
      } else pending.push(...entries);
    };
    const onStatus = (update: ExecutionDto) => {
      if (update.id === executionId) setExecution((current) => newer(current, update));
    };
    // Debug runs: where the run stopped (also sent on subscribe when it is already stopped).
    const onDebug = (state: DebugState) => {
      if (state.executionId === executionId) setDebugState(state.state === 'Paused' ? state : null);
    };
    const subscribe = () => void socket.emit(MONITOR_EVENTS.subscribe, executionId);

    socket.on(MONITOR_EVENTS.log, onLog);
    socket.on(MONITOR_EVENTS.status, onStatus);
    socket.on(MONITOR_EVENTS.debug, onDebug);
    socket.on('connect', subscribe);
    if (socket.connected) subscribe();

    void Promise.all([executionService.get(executionId), executionService.logs(executionId)]).then(([snapshot, stored]) => {
      if (!active) return;
      snapshotLoaded = true;
      setExecution((current) => newer(current, snapshot));
      // Live entries that arrived while loading and are not yet in the stored snapshot.
      storedKeys = new Set(stored.map(keyOf));
      setLogs([...stored, ...pending.filter((log) => !storedKeys.has(keyOf(log)))]);
    }, (error: unknown) => {
      // Missing, or not visible to this user.
      if (active && toApiError(error)?.statusCode === 404) setNotFound(true);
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
      socket.off(MONITOR_EVENTS.debug, onDebug);
      socket.off('connect', subscribe);
      socket.emit(MONITOR_EVENTS.unsubscribe, executionId);
    };
  }, [executionId]);

  const finished = execution ? FINISHED_EXECUTION_STATUSES.includes(execution.status) : false;
  return { execution, logs, finished, notFound, debugState: finished ? null : debugState };
}
