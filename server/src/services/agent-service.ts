import {
  AGENT_EVENTS,
  type AdminAgentDto,
  type AgentApprovalStatus,
  type AgentDto,
  type AgentHandshake,
  type AgentInstallationCheckResponse,
  type AgentStatus,
  type UpdateAgentRequest,
  agentModeOf,
  wakeTargetsOf,
} from '@task1/shared';
import type { Agent, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditAction, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';
import type { WakeService } from './wake-service.js';

type CurrentExecution = AgentDto['currentExecution'];

function wakeTargetsJson(reported: unknown): string | null {
  const targets = wakeTargetsOf(reported);
  return targets.length > 0 ? JSON.stringify(targets) : null;
}

export interface AgentWakeResult {
  /** True when packets were sent; the machine connects once it has started (a few minutes). */
  sent: boolean;
  relays: number;
}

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
    approvalStatus: agent.approvalStatus as AgentApprovalStatus,
    currentExecution: connected ? current : null,
    canWake: agent.wakeTargetsJson !== null,
    mode: agentModeOf(agent.unattended),
  };
}

/** Agent registry: identities in the database, liveness from the socket hub. */
export class AgentService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly wakeService: WakeService,
    /** Refuses approving more agents than the license's runners. */
    private readonly license?: { assertRunnerSeat(agentId: number | null, unattended: boolean | null): Promise<void> },
  ) {}

  private readonly approvalListeners: ((agentId: number) => void)[] = [];
  private readonly availableListeners: ((agentId: number) => void)[] = [];

  /** Called after an administrator approves an agent (e.g. to send it the triggers it watches). */
  onApproved(listener: (agentId: number) => void): void {
    this.approvalListeners.push(listener);
  }

  /** Called when an agent may take a run: it connected, finished a run or was approved. */
  onAvailable(listener: (agentId: number) => void): void {
    this.availableListeners.push(listener);
  }

  notifyAvailable(agentId: number): void {
    for (const listener of this.availableListeners) listener(agentId);
  }

  /** Wakes an offline agent's machine with Wake-on-LAN (an administrator's Wake button). */
  async wake(id: number, actor: AuthUser, ipAddress: string): Promise<AgentWakeResult> {
    const agent = await this.prisma.agent.findFirst({ where: { id, isActive: true } });
    if (!agent) throw AppError.notFound('Agent not found');
    if (this.hub.isAgentConnected(id)) throw AppError.conflict(`Agent '${agent.name}' is online`);
    if (agent.wakeTargetsJson === null) {
      throw AppError.conflict(`Agent '${agent.name}' has not reported its network cards: it does so when it connects (needs a wired network card and a current agent)`);
    }
    const result = await this.wakeService.wake([id]);
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.agentWake, entityType: 'Agent', entityId: id, details: { name: agent.name, relays: result.relays }, ipAddress });
    return { sent: result.agents.length > 0, relays: result.relays };
  }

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
    if (existing?.approvalStatus === 'Rejected') throw AppError.forbidden('This agent was rejected by an administrator');

    const nameOwner = await this.prisma.agent.findUnique({ where: { name: handshake.name } });
    if (nameOwner && nameOwner.machineKey !== handshake.machineKey) {
      throw AppError.conflict(`Another machine already uses the agent name '${handshake.name}'`);
    }

    // Older agents do not say how they were installed: they count as robots (null).
    const unattended = handshake.unattended ?? null;
    // A new machine that is approved at once (no approval required) takes a runner seat when it is
    // a robot. An approved workstation reinstalled as a robot needs one too: over the license it may
    // not connect until a seat is free (or it is installed as a workstation again).
    const approveNew = !existing && !(await this.settings.get('agents.requireApproval'));
    if (approveNew) await this.license?.assertRunnerSeat(null, unattended);
    if (existing?.approvalStatus === 'Approved' && existing.unattended === false && unattended !== false) {
      await this.license?.assertRunnerSeat(existing.id, unattended);
    }

    const details = {
      name: handshake.name,
      machineName: handshake.machineName ?? null,
      ipAddress,
      osVersion: handshake.osVersion ?? null,
      agentVersion: handshake.agentVersion ?? null,
      status: 'Online',
      lastHeartbeatAt: new Date(),
      unattended,
      // Older agents report no cards: what an earlier connection reported stays.
      ...(handshake.wake !== undefined ? { wakeTargetsJson: wakeTargetsJson(handshake.wake) } : {}),
    };
    return this.prisma.agent.upsert({
      where: { machineKey: handshake.machineKey },
      // New agents wait for an administrator when approval is required.
      create: { machineKey: handshake.machineKey, approvalStatus: approveNew ? 'Approved' : 'Pending', ...details },
      update: details,
    });
  }

  /** For the agent installer: would {@link register} accept this name, and will the agent wait for approval. */
  async installationCheck(name: string, machineKey: string | undefined): Promise<AgentInstallationCheckResponse> {
    const [nameOwner, existing] = await Promise.all([
      this.prisma.agent.findUnique({ where: { name }, select: { machineKey: true } }),
      machineKey ? this.prisma.agent.findUnique({ where: { machineKey }, select: { approvalStatus: true } }) : null,
    ]);
    const requiresApproval = existing ? existing.approvalStatus !== 'Approved' : Boolean(await this.settings.get('agents.requireApproval'));
    return { nameAvailable: !nameOwner || nameOwner.machineKey === machineKey, requiresApproval };
  }

  async heartbeat(agentId: number, runningExecutions: number): Promise<void> {
    await this.setStatus(agentId, runningExecutions > 0 ? 'Busy' : 'Online');
  }

  async setStatus(agentId: number, status: AgentStatus): Promise<void> {
    const before = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { status: true } });
    await this.prisma.agent.update({ where: { id: agentId }, data: { status, lastHeartbeatAt: new Date() } });
    if (before?.status !== status) this.hub.notifyAgentsChanged();
  }

  /** Every agent, including deactivated and unapproved ones, with its groups and run count. */
  async adminList(): Promise<AdminAgentDto[]> {
    const [base, agents] = await Promise.all([
      this.list(),
      this.prisma.agent.findMany({
        orderBy: { name: 'asc' },
        include: { groupMembers: { include: { group: { select: { id: true, name: true } } } }, _count: { select: { executions: true } } },
      }),
    ]);
    const live = new Map(base.map((agent) => [agent.id, agent]));
    return agents.map((agent) => ({
      ...(live.get(agent.id) ?? toDto(agent, false)),
      // The machine key identifies the installation; only its end is shown.
      machineKeyHint: `…${agent.machineKey.slice(-6)}`,
      isActive: agent.isActive,
      groups: agent.groupMembers.map((member) => member.group).sort((a, b) => a.name.localeCompare(b.name)),
      executionCount: agent._count.executions,
      createdAt: agent.createdAt.toISOString(),
    }));
  }

  /**
   * Approves, rejects, deactivates or re-activates an agent. A rejected or deactivated agent is
   * disconnected at once (its running execution fails) and may not reconnect.
   */
  async update(id: number, input: UpdateAgentRequest, actor: AuthUser, ipAddress: string): Promise<AdminAgentDto> {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw AppError.notFound('Agent not found');
    // Approving, or turning an approved agent on again, takes a runner seat of the license.
    const approvedAfter = (input.approvalStatus ?? agent.approvalStatus) === 'Approved' && (input.isActive ?? agent.isActive);
    const approvedBefore = agent.approvalStatus === 'Approved' && agent.isActive;
    if (approvedAfter && !approvedBefore) await this.license?.assertRunnerSeat(id, agent.unattended);
    await this.prisma.agent.update({
      where: { id },
      data: {
        ...(input.approvalStatus !== undefined ? { approvalStatus: input.approvalStatus } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });

    const actions: AuditAction[] = [];
    if (input.approvalStatus !== undefined && input.approvalStatus !== agent.approvalStatus) {
      if (input.approvalStatus === 'Approved') actions.push(AUDIT_ACTIONS.agentApprove);
      if (input.approvalStatus === 'Rejected') actions.push(AUDIT_ACTIONS.agentReject);
    }
    if (input.isActive !== undefined && input.isActive !== agent.isActive) {
      actions.push(input.isActive ? AUDIT_ACTIONS.agentActivate : AUDIT_ACTIONS.agentDeactivate);
    }
    for (const action of actions) {
      await this.audit.record({ userId: actor.id, action, entityType: 'Agent', entityId: id, details: { name: agent.name }, ipAddress });
    }
    if (input.approvalStatus === 'Rejected' || input.isActive === false) this.hub.disconnectAgent(id);
    else if (input.approvalStatus !== undefined && input.approvalStatus !== agent.approvalStatus) {
      this.hub.emitToAgent(id, AGENT_EVENTS.approval, { status: input.approvalStatus });
      if (input.approvalStatus === 'Approved') {
        for (const listener of this.approvalListeners) listener(id);
        this.notifyAvailable(id);
      }
    }
    this.hub.notifyAgentsChanged();

    const updated = (await this.adminList()).find((entry) => entry.id === id);
    if (!updated) throw AppError.notFound('Agent not found');
    return updated;
  }

  /** On server start nobody is connected yet. */
  async markAllOffline(): Promise<void> {
    await this.prisma.agent.updateMany({ where: { status: { not: 'Offline' } }, data: { status: 'Offline' } });
  }
}
