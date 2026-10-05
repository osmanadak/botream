import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { selectorHealthService } from '@/services/selectorHealthService';

const selectorHealthKeys = {
  summary: (days: number) => ['selector-health', 'summary', days] as const,
  report: (days: number) => ['selector-health', 'report', days] as const,
};

/** Selector health figures for the dashboard (refreshed every minute). */
export function useSelectorHealthSummary(days: number, enabled = true) {
  return useQuery({ queryKey: selectorHealthKeys.summary(days), queryFn: () => selectorHealthService.summary(days), enabled, refetchInterval: 60_000 });
}

export function useSelectorHealthReport(days: number) {
  return useQuery({ queryKey: selectorHealthKeys.report(days), queryFn: () => selectorHealthService.report(days), placeholderData: keepPreviousData });
}
