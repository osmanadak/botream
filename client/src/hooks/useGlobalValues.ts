import { useEffect, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { collectVariables, type Command, type CreateGlobalValueRequest, type DeclaredVariable, type UpdateGlobalValueRequest } from '@botream/shared';
import { globalValueService } from '@/services/globalValueService';
import { useAuthStore } from '@/store/authStore';

const globalValuesKey = ['global-values'] as const;

/**
 * The names of the global values, for code that runs outside React (the code editor's
 * completions of `$Global.`). Kept up to date by {@link useGlobalValues}.
 */
export const useGlobalValueNames = create<{ names: readonly string[] }>(() => ({ names: [] }));

/** The global values (users with the globals.manage permission); also keeps {@link useGlobalValueNames} current. */
export function useGlobalValues() {
  const canRead = useAuthStore((state) => state.can('globals.manage'));
  const query = useQuery({ queryKey: globalValuesKey, queryFn: globalValueService.list, enabled: canRead, staleTime: 30_000 });
  useEffect(() => {
    if (query.data) useGlobalValueNames.setState({ names: query.data.map((global) => global.name) });
  }, [query.data]);
  return query;
}

/** collectVariables with the global values as the fields of `$Global$`. */
export function useTaskVariables(commands: readonly Command[]): DeclaredVariable[] {
  useGlobalValues();
  const globals = useGlobalValueNames((state) => state.names);
  return useMemo(() => collectVariables(commands, { globals }), [commands, globals]);
}

export function useGlobalValueMutations() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: globalValuesKey });
  return {
    create: useMutation({ mutationFn: (request: CreateGlobalValueRequest) => globalValueService.create(request), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: UpdateGlobalValueRequest }) => globalValueService.update(id, request), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => globalValueService.remove(id), onSuccess: refresh }),
  };
}
