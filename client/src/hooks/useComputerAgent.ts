import { useEffect } from 'react';
import type { AgentDto } from '@botream/shared';
import { useAuthStore } from '@/store/authStore';

const STORAGE_KEY = 'botream.computerAgent';

/** The agent last used in this browser for a capture, a recording or a window or file list. */
function rememberedAgent(): number | undefined {
  try {
    const value = Number(localStorage.getItem(STORAGE_KEY));
    return Number.isInteger(value) && value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Notes the agent chosen for this computer, so the next "choose the agent" question starts with it. */
export function rememberComputerAgent(agentId: number | undefined): void {
  if (agentId === undefined) return;
  try {
    localStorage.setItem(STORAGE_KEY, String(agentId));
  } catch {
    // Storage blocked: the agent is simply not preselected next time.
  }
}

/**
 * The agent of this computer among the online ones: the one last used in this browser, else the
 * person's own workstation when exactly one is online.
 */
export function preferredComputerAgent(online: AgentDto[], userId: number | undefined): number | undefined {
  const remembered = rememberedAgent();
  if (remembered !== undefined && online.some((agent) => agent.id === remembered)) return remembered;
  const own = online.filter((agent) => userId !== undefined && agent.owner?.id === userId);
  return own.length === 1 ? own[0]!.id : undefined;
}

/** While `asking` (several agents are online), preselects the agent of this computer when none is chosen yet. */
export function usePreselectComputerAgent(asking: boolean, agents: AgentDto[], agentId: number | undefined, setAgentId: (agentId: number) => void): void {
  const userId = useAuthStore((state) => state.user?.id);
  useEffect(() => {
    if (!asking || agentId !== undefined) return;
    const preferred = preferredComputerAgent(
      agents.filter((agent) => agent.status !== 'Offline'),
      userId,
    );
    if (preferred !== undefined) setAgentId(preferred);
  }, [asking, agents, agentId, setAgentId, userId]);
}
