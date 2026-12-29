import { useEffect, useState } from 'react';
import type { OpenWindow } from '@botream/shared';
import { useAgents } from '@/hooks/useExecutions';
import { rememberComputerAgent, usePreselectComputerAgent } from '@/hooks/useComputerAgent';
import { t } from '@/i18n';
import { captureService } from '@/services/captureService';
import { getErrorMessage, toApiError } from '@/utils/apiError';

export type OpenWindowsState =
  | { name: 'loading' }
  | { name: 'choose-agent' }
  | { name: 'loaded'; windows: OpenWindow[] }
  | { name: 'error'; message: string };

export interface OpenWindows {
  state: OpenWindowsState;
  /** Online agents, for choosing one when several are online. */
  agents: NonNullable<ReturnType<typeof useAgents>['data']>;
  agentId: number | undefined;
  setAgentId: (agentId: number) => void;
  refresh: () => void;
}

/** The titled windows open on the agent machine, loaded while `enabled` is true. */
export function useOpenWindows(enabled: boolean): OpenWindows {
  const { data: agents = [] } = useAgents(enabled);
  const [agentId, setAgentId] = useState<number | undefined>();
  const [state, setState] = useState<OpenWindowsState>({ name: 'loading' });
  const [reload, setReload] = useState(0);
  usePreselectComputerAgent(state.name === 'choose-agent', agents, agentId, setAgentId);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setState({ name: 'loading' });
    captureService.listWindows(agentId).then(
      (windows) => {
        if (!active) return;
        rememberComputerAgent(agentId);
        setState({ name: 'loaded', windows });
      },
      (error: unknown) => {
        if (!active) return;
        const apiError = toApiError(error);
        if (apiError?.statusCode === 409 && apiError.message.startsWith('Several agents are online')) setState({ name: 'choose-agent' });
        else setState({ name: 'error', message: getErrorMessage(error, t('Could not list the windows')) });
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, agentId, reload]);

  return {
    state,
    agents: agents.filter((agent) => agent.status !== 'Offline'),
    agentId,
    setAgentId,
    refresh: () => setReload((value) => value + 1),
  };
}
