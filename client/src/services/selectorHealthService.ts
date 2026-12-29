import {
  commandSelectorHealthListSchema,
  selectorHealthReportSchema,
  selectorHealthSummarySchema,
  type CommandSelectorHealth,
  type SelectorHealthLookup,
  type SelectorHealthReport,
  type SelectorHealthSummary,
} from '@botream/shared';
import { httpClient } from './httpClient';

export const selectorHealthService = {
  /** The figures for the dashboard. */
  async summary(days: number): Promise<SelectorHealthSummary> {
    const { data } = await httpClient.get<unknown>('/selector-health/summary', { params: { days } });
    return selectorHealthSummarySchema.parse(data);
  },
  /** Every element command that ran in the period, worst first. */
  async report(days: number): Promise<SelectorHealthReport> {
    const { data } = await httpClient.get<unknown>('/selector-health', { params: { days } });
    return selectorHealthReportSchema.parse(data);
  },
  /** The selectors of these commands that need attention (the editor's warnings). */
  async lookup(request: SelectorHealthLookup): Promise<CommandSelectorHealth[]> {
    const { data } = await httpClient.post<unknown>('/selector-health/lookup', request);
    return commandSelectorHealthListSchema.parse(data);
  },
};
