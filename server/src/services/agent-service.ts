import type { AgentDto, AgentHandshake, AgentStatus } from '@task1/shared';
import type { Agent, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';

type CurrentExecution = AgentDto['currentExecution'];

function toDto(agent: Agent, connected: boolean, current: CurrentExecution = null): AgentDto {
  return {
    id: agent.id,
    name: agent.name,
    machineName: agent.machineName,
    ipAddress: agent.ipAddress,
    osVersion: agent.osVersion,
    agentVersion: agent.agentVersion,
    // The database may still say Online after a crash; the live socket is the truth.
    status: connected ? (agent.status as AgentStatus) : 'Offline',
    lastHeartbeatAt: agent.lastHeartbeatAt?.toISOString() ?? null,
    currentExecution: connected ? current : null,
  };
}

/** Agent registry: identities in the database, liveness from the socket hub. */
export class AgentService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
  ) {}

  async list(): Promise<AgentDto[]> {
    const [agents, active] = await Promise.all([
      this.prisma.agent.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
      this.prisma.execution.findMany({
        where: { status: { in: ['Pending', 'Running'] } },
        select: { id: true, agentId: true, startedAt: true, task: { select: { name: true } } },
        orderBy: { id: 'desc' },
      }),
    ]);
    const current = new Map<number, CurrentExecution>();
    for (const execution of active) {
      if (!current.has(execution.agentId)) {
        current.set(execution.agentId, { id: execution.id.toString(), taskName: execution.task.name, startedAt: execution.startedAt?.toISOString() ?? null });
      }
    }
    return agents.map((agent) => toDto(agent, this.hub.isAgentConnected(agent.id), current.get(agent.id) ?? null));
  }

  /**
   * Registers a connecting agent by its machine key (created once per installation). A name
   * already used by another machine is refused so that agents stay distinguishable.
   */
  async register(handshake: AgentHandshake, ipAddress: string): Promise<Agent> {
    const existing = await this.prisma.agent.findUnique({ where: { machineKey: handshake.machineKey } });
    if (existing && !existing.isActive) throw AppError.forbidden('This agent has been deactivated');

    const nameOwner = await this.prisma.agent.findUnique({ where: { name: handshake.name } });
    if (nameOwner && nameOwner.machineKey !== handshake.machineKey) {
      throw AppError.conflict(`Another machine already uses the agent name '${handshake.name}'`);
    }

    const details = {
      name: handshake.name,
      machineName: handshake.machineName ?? null,
      ipAddress,
      osVersion: handshake.osVersion ?? null,
      agentVersion: handshake.agentVersion ?? null,
      status: 'Online',
      lastHeartbeatAt: new Date(),
    };
    return this.prisma.agent.upsert({
      where: { machineKey: handshake.machineKey },
      create: { machineKey: handshake.machineKey, ...details },
      update: details,
    });
  }

  async heartbeat(agentId: number, runningExecutions: number): Promise<void> {
    await this.setStatus(agentId, runningExecutions > 0 ? 'Busy' : 'Online');
  }

  async setStatus(agentId: number, status: AgentStatus): Promise<void> {
    const before = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { status: true } });
    await this.prisma.agent.update({ where: { id: agentId }, data: { status, lastHeartbeatAt: new Date() } });
    if (before?.status !== status) this.hub.notifyAgentsChanged();
  }

  /** On server start nobody is connected yet. */
  async markAllOffline(): Promise<void> {
    await this.prisma.agent.updateMany({ where: { status: { not: 'Offline' } }, data: { status: 'Offline' } });
  }
}
