import type { Namespace, Socket } from 'socket.io';
import { MONITOR_EVENTS } from '@botream/shared';

/**
 * The seam between services and Socket.io: services push to agents and to watching browsers
 * through this hub without knowing about sockets. Until `attach` is called (tests, scripts)
 * nothing is connected and every send reports failure.
 */
export class RealtimeHub {
  private agentsNamespace: Namespace | null = null;
  private monitorNamespace: Namespace | null = null;
  private readonly agentSockets = new Map<number, Socket>();

  attach(agents: Namespace, monitor: Namespace): void {
    this.agentsNamespace = agents;
    this.monitorNamespace = monitor;
  }

  /** Remembers the live socket of an agent; a newer connection replaces an older one. */
  addAgent(agentId: number, socket: Socket): Socket | undefined {
    const previous = this.agentSockets.get(agentId);
    this.agentSockets.set(agentId, socket);
    return previous;
  }

  /** Forgets the socket unless a newer connection of the same agent already replaced it. */
  removeAgent(agentId: number, socket: Socket): boolean {
    if (this.agentSockets.get(agentId) !== socket) return false;
    this.agentSockets.delete(agentId);
    return true;
  }

  isAgentConnected(agentId: number): boolean {
    return this.agentSockets.has(agentId);
  }

  /** True when the agent's connection announced this capability (see the agent handshake). */
  agentSupports(agentId: number, capability: string): boolean {
    const capabilities: unknown = this.agentSockets.get(agentId)?.data.capabilities;
    return Array.isArray(capabilities) && capabilities.includes(capability);
  }

  connectedAgentIds(): number[] {
    return [...this.agentSockets.keys()];
  }

  /** Closes an agent's connection (rejected or deactivated by an administrator). */
  disconnectAgent(agentId: number): void {
    this.agentSockets.get(agentId)?.disconnect(true);
  }

  /** Browsers connected to the monitor namespace. */
  monitorClientCount(): number {
    return this.monitorNamespace?.sockets.size ?? 0;
  }

  /** Emits to an agent and waits for its acknowledgement; false when offline, rejected or timed out. */
  async sendToAgent(agentId: number, event: string, payload: unknown, timeoutMs = 10_000): Promise<boolean> {
    const socket = this.agentSockets.get(agentId);
    if (!socket) return false;
    try {
      const reply: unknown = await socket.timeout(timeoutMs).emitWithAck(event, payload);
      return typeof reply === 'object' && reply !== null && (reply as { accepted?: unknown }).accepted === true;
    } catch {
      return false;
    }
  }

  /** Emits to an agent and returns its acknowledgement payload; null when offline or timed out. */
  async requestFromAgent(agentId: number, event: string, payload: unknown, timeoutMs = 10_000): Promise<unknown> {
    const socket = this.agentSockets.get(agentId);
    if (!socket) return null;
    try {
      return (await socket.timeout(timeoutMs).emitWithAck(event, payload)) as unknown;
    } catch {
      return null;
    }
  }

  /** Fire-and-forget emit to an agent (false when it is offline). */
  emitToAgent(agentId: number, event: string, payload: unknown): boolean {
    const socket = this.agentSockets.get(agentId);
    socket?.emit(event, payload);
    return socket !== undefined;
  }

  notifyExecution(executionId: string, event: string, payload: unknown): void {
    this.monitorNamespace?.to(executionRoom(executionId)).emit(event, payload);
  }

  /** Tells every monitor that execution lists and metrics changed (no data: clients refetch). */
  notifyExecutionsChanged(): void {
    this.monitorNamespace?.emit(MONITOR_EVENTS.executions);
  }

  notifyAgentsChanged(): void {
    this.monitorNamespace?.emit(MONITOR_EVENTS.agents);
  }

  /** A human task was created, completed or went away (the Inbox and its count refresh). */
  notifyHumanTasksChanged(): void {
    this.monitorNamespace?.emit(MONITOR_EVENTS.humanTasks);
  }

  get attached(): boolean {
    return this.agentsNamespace !== null;
  }
}

export function executionRoom(executionId: string): string {
  return `execution:${executionId}`;
}

/** The execution id of an executionRoom name, or null for any other room. */
export function executionIdOfRoom(room: string): string | null {
  return /^execution:(\d+)$/.exec(room)?.[1] ?? null;
}
