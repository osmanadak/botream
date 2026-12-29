import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentationSource, UpdateTaskDocumentationRequest } from '@botream/shared';
import { taskDocumentationService } from '@/services/taskDocumentationService';

/** Under ['tasks'], so every change to tasks (save, push, pull) regenerates the documentation too. */
export const documentationKeys = {
  all: (id: number) => ['tasks', 'documentation', id] as const,
  detail: (id: number, source: DocumentationSource) => ['tasks', 'documentation', id, source] as const,
};

/** Generated on the server from the task as it is now: never kept stale on the client. */
export function useTaskDocumentation(id: number | null, source: DocumentationSource, enabled: boolean) {
  return useQuery({
    queryKey: documentationKeys.detail(id ?? 0, source),
    queryFn: () => taskDocumentationService.get(id!, source),
    enabled: enabled && id !== null,
    staleTime: 0,
  });
}

export function useSaveTaskDocumentation(id: number | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: UpdateTaskDocumentationRequest) => taskDocumentationService.update(id!, request),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: documentationKeys.all(id ?? 0) }),
  });
}
