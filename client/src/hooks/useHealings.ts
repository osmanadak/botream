import { useEffect, useMemo } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Command, HealingSuggestion } from '@botream/shared';
import { create } from 'zustand';
import { healingService } from '@/services/healingService';

const healingKeys = {
  all: ['healings'] as const,
  lookup: (ids: string) => ['healings', ids] as const,
};

/** Ids of the element commands (capture, desktop) with captured object properties: the ones the agent can heal. */
function healableIds(commands: readonly Command[]): string[] {
  const ids: string[] = [];
  const visit = (list: readonly Command[]) => {
    for (const command of list) {
      if ((command.type === 'capture' || command.type === 'desktop') && command.params.properties) ids.push(command.id);
      if (command.body) visit(command.body);
      for (const branch of command.branches ?? []) visit(branch.body ?? []);
    }
  };
  visit(commands);
  return ids.sort();
}

/** Ids of the commands with a suggestion, for the badge on their blocks (kept by the properties panel). */
export const useHealedCommands = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

/** Self-healing suggestions of the task's commands, by command id (refreshed every minute and on focus). */
export function useHealingSuggestions(commands: readonly Command[]): ReadonlyMap<string, HealingSuggestion> {
  const key = useMemo(() => healableIds(commands).join(','), [commands]);
  const query = useQuery({
    queryKey: healingKeys.lookup(key),
    queryFn: () => healingService.lookup(key.split(',')),
    enabled: key.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    // Suggestions are an extra: a failed lookup must not disturb editing.
    retry: false,
  });
  const suggestions = useMemo(() => new Map((query.data ?? []).map((suggestion) => [suggestion.commandId, suggestion])), [query.data]);
  useEffect(() => {
    useHealedCommands.setState({ ids: new Set(suggestions.keys()) });
    return () => useHealedCommands.setState({ ids: new Set() });
  }, [suggestions]);
  return suggestions;
}

/** Applies (after the command was changed) or dismisses a suggestion; either way it is gone. */
export function useResolveHealing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commandId, applied }: { commandId: string; applied: boolean }) => healingService.dismiss(commandId, applied),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: healingKeys.all }),
  });
}
