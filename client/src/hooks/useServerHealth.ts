import { useQuery } from '@tanstack/react-query';
import { systemService } from '@/services/systemService';

export function useServerHealth() {
  return useQuery({
    queryKey: ['system', 'health'],
    queryFn: systemService.getHealth,
    refetchInterval: 30_000,
    retry: false,
  });
}
