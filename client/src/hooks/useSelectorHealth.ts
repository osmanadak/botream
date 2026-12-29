import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ELEMENT_COMMAND_TYPES, type Command, type CommandSelectorHealth, type TaskWorkspace } from '@botream/shared';
import { selectorHealthService } from '@/services/selectorHealthService';

const selectorHealthKeys = {
  summary: (days: number) => ['selector-health', 'summary', days] as const,
  report: (days: number) => ['selector-health', 'report', days] as const,
  lookup: (workspace: TaskWorkspace, ids: string) => ['selector-health', 'lookup', workspace, ids] as const,
};

/** How far back the editor's warnings look (the default period of the Selector health page). */
const EDITOR_DAYS = 7;
const NO_PROBLEMS: ReadonlyMap<string, CommandSelectorHealth> = new Map();

/** Ids of the element commands (capture, desktop): the ones the agent reports selector health for. */
function elementCommandIds(commands: readonly Command[]): string[] {
  const ids: string[] = [];
  const visit = (list: readonly Command[]) => {
    for (const command of list) {
      if (ELEMENT_COMMAND_TYPES.includes(command.type)) ids.push(command.id);
      if (command.body) visit(command.body);
      for (const branch of command.branches ?? []) visit(branch.body ?? []);
    }
  };
  visit(commands);
  return ids.sort().slice(0, 1000);
}

/**
 * The editor's element commands whose selectors need attention (broken, healed, found by a
 * fallback, drifting in recent runs), by command id. The blocks editor and the properties panel
 * share the query; refreshed every minute and on focus.
 */
export function useCommandSelectorHealth(commands: readonly Command[], workspace: TaskWorkspace): ReadonlyMap<string, CommandSelectorHealth> {
  const key = useMemo(() => elementCommandIds(commands).join(','), [commands]);
  const query = useQuery({
    queryKey: selectorHealthKeys.lookup(workspace, key),
    queryFn: () => selectorHealthService.lookup({ commandIds: key.split(','), workspace, days: EDITOR_DAYS }),
    enabled: key.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    // Warnings are an extra: a failed lookup must not disturb editing.
    retry: false,
  });
  return useMemo(() => (query.data && key.length > 0 ? new Map(query.data.map((item) => [item.commandId, item])) : NO_PROBLEMS), [query.data, key]);
}

/** Selector health figures for the dashboard (refreshed every minute). */
export function useSelectorHealthSummary(days: number, enabled = true) {
  return useQuery({ queryKey: selectorHealthKeys.summary(days), queryFn: () => selectorHealthService.summary(days), enabled, refetchInterval: 60_000 });
}

export function useSelectorHealthReport(days: number) {
  return useQuery({ queryKey: selectorHealthKeys.report(days), queryFn: () => selectorHealthService.report(days), placeholderData: keepPreviousData });
}
