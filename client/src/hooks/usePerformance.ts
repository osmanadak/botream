import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PerformanceQuery, SaveBusinessUnitRequest } from '@botream/shared';
import { performanceService } from '@/services/performanceService';

const unitsKey = ['business-units'] as const;

/** Business units for pickers (active ones) or administration (all). */
export function useBusinessUnits(enabled = true, includeInactive = false) {
  return useQuery({ queryKey: [...unitsKey, includeInactive], queryFn: () => performanceService.businessUnits(includeInactive), enabled, staleTime: 60_000 });
}

export function useBusinessUnitMutations() {
  const queryClient = useQueryClient();
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: unitsKey }), queryClient.invalidateQueries({ queryKey: ['tasks'] })]);
  return {
    create: useMutation({ mutationFn: (request: SaveBusinessUnitRequest) => performanceService.createBusinessUnit(request), onSuccess: refresh }),
    update: useMutation({ mutationFn: ({ id, request }: { id: number; request: Partial<SaveBusinessUnitRequest> }) => performanceService.updateBusinessUnit(id, request), onSuccess: refresh }),
    remove: useMutation({ mutationFn: (id: number) => performanceService.removeBusinessUnit(id), onSuccess: refresh }),
  };
}

export function usePerformanceReport(query: PerformanceQuery) {
  return useQuery({ queryKey: ['performance', query], queryFn: () => performanceService.report(query), placeholderData: keepPreviousData });
}
