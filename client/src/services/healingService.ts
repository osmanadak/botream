import { healingSuggestionSchema, type HealingSuggestion } from '@botream/shared';
import { httpClient } from './httpClient';

export const healingService = {
  /** The latest self-healing of each of these commands (only commands that were healed are listed). */
  async lookup(commandIds: readonly string[]): Promise<HealingSuggestion[]> {
    const { data } = await httpClient.post<unknown>('/healings/lookup', { commandIds });
    return healingSuggestionSchema.array().parse(data);
  },
  /** Forgets the command's healings; `applied` when the suggested locator was put into the command. */
  async dismiss(commandId: string, applied: boolean): Promise<void> {
    await httpClient.delete(`/healings/${encodeURIComponent(commandId)}`, { params: { applied } });
  },
};
