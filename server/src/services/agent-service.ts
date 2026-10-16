import { randomBytes } from 'node:crypto';
import {
  AGENT_EVENTS,
  AGENT_SECRET_CAPABILITY,
  AGENT_SECRET_EVENT,
  type AdminAgentDto,
  type AgentApprovalStatus,
  type AgentDto,
  type AgentHandshake,
  type AgentInstallationCheckResponse,
  type AgentStatus,
  type UpdateAgentAccessRequest,
  type UpdateAgentRequest,
  agentModeOf,
  wakeTargetsOf,
} from '@task1/shared';
import type { Agent, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { secretsMatch, sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditAction, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';
import type { WakeService } from './wake-service.js';

type CurrentExecution = AgentDto['currentExecution'];
type AgentWithOwner = Agent & { owner: { id: number; username: string } | null };

const OWNER_INCLUDE = { owner: { select: { id: true, username: true } } } as const;

/** Refused handshake of an agent whose own secret does not match (someone else with its token and machine key). */
export const AGENT_IDENTITY_MISMATCH = "This agent's identity does not match; reset its identity on the Agents page or reinstall the agent";

function wakeTargetsJson(reported: unknown): string | null {
  const targets = wakeTargetsOf(reported);
  return targets.length > 0 ? JSON.stringify(targets) : null;
}

export interface AgentWakeResult {
  /** True when packets were sent; the machine connects once it has started (a few minutes). */
  sent: boolean;
  relays: number;
}

function toDto(agent: AgentWithOwner, connected: boolean, current: CurrentExecution = null, supportsSecret = false): AgentDto {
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
    owner: agent.owner,
    allowCapture: agent.allowCapture,
    identity: agent.secretHash ? 'secured' : connected && supportsSecret ? 'pending' : 'legacy',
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
      this.prisma.agent.findMany({ where: { isActive: true }, include: OWNER_INCLUDE, orderBy: { name: 'asc' } }),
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
    return agents.map((agent) => this.dtoOf(agent, current.get(agent.id) ?? null));
  }

  private dtoOf(agent: AgentWithOwner, current: CurrentExecution = null): AgentDto {
    return toDto(agent, this.hub.isAgentConnected(agent.id), current, this.hub.agentSupports(agent.id, AGENT_SECRET_CAPABILITY));
  }

  /**
   * Registers a connecting agent by its machine key (created once per installation). A name
   * already used by another machine is refused so that agents stay distinguishable.
   */
  async register(handshake: AgentHandshake, ipAddress: string, tokenVerified = true): Promise<Agent> {
    const existing = await this.prisma.agent.findUnique({ where: { machineKey: handshake.machineKey } });
    // Without the registration token only an agent that was issued its own secret may connect
    // (it dropped the token, which others on its machine could read); everyone else needs the token.
    if (!tokenVerified && !existing?.secretHash) {
      await this.audit.record({
        userId: null,
        action: AUDIT_ACTIONS.agentConnectRejected,
        entityType: 'Agent',
        ...(existing ? { entityId: existing.id } : {}),
        details: { reason: 'no token', name: existing?.name ?? handshake.name },
        ipAddress,
      });
      throw AppError.unauthorized('Invalid agent credentials');
    }
    // Once issued, the agent's own secret must come with its machine key (and the token, while the
    // agent still has it): without it, someone else is trying to stand in for the agent.
    if (existing?.secretHash && !(handshake.agentSecret && secretsMatch(existing.secretHash, sha256(handshake.agentSecret)))) {
      await this.audit.record({
        userId: null,
        action: AUDIT_ACTIONS.agentConnectRejected,
        entityType: 'Agent',
        entityId: existing.id,
        details: { reason: 'identity mismatch', name: existing.name },
        ipAddress,
      });
      throw AppError.forbidden(AGENT_IDENTITY_MISMATCH);
    }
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
        include: { ...OWNER_INCLUDE, groupMembers: { include: { group: { select: { id: true, name: true } } } }, _count: { select: { executions: true } } },
      }),
    ]);
    const live = new Map(base.map((agent) => [agent.id, agent]));
    return agents.map((agent) => ({
      ...(live.get(agent.id) ?? this.dtoOf(agent)),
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

  /**
   * Who may use the agent by hand: the owner of a workstation (only they and agent managers run
   * tasks and capture on it) and, for robots, whether people who edit tasks may capture on it.
   */
  async updateAccess(id: number, input: UpdateAgentAccessRequest, actor: AuthUser, ipAddress: string): Promise<AdminAgentDto> {
    const agent = await this.prisma.agent.findUnique({ where: { id }, include: OWNER_INCLUDE });
    if (!agent) throw AppError.notFound('Agent not found');
    let ownerName: string | null | undefined;
    if (input.ownerUserId !== undefined && input.ownerUserId !== null) {
      const owner = await this.prisma.user.findFirst({ where: { id: input.ownerUserId, isActive: true }, select: { username: true } });
      if (!owner) throw AppError.badRequest('User not found');
      ownerName = owner.username;
    } else if (input.ownerUserId === null) ownerName = null;
    await this.prisma.agent.update({
      where: { id },
      data: {
        ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
        ...(input.allowCapture !== undefined ? { allowCapture: input.allowCapture } : {}),
      },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.agentAccessUpdate,
      entityType: 'Agent',
      entityId: id,
      details: {
        name: agent.name,
        ...(ownerName !== undefined ? { owner: { from: agent.owner?.username ?? null, to: ownerName } } : {}),
        ...(input.allowCapture !== undefined ? { allowCapture: input.allowCapture } : {}),
      },
      ipAddress,
    });
    this.hub.notifyAgentsChanged();
    return this.adminEntry(id);
  }

  /**
   * Gives a connected agent that keeps its own secret (AGENT_SECRET_CAPABILITY) and has none yet a
   * new one (trust on first use). Stored only once the agent confirmed it saved the secret, so an
   * agent that missed it is not locked out; it gets another on its next connection.
   */
  async issueSecret(agentId: number, ipAddress: string): Promise<boolean> {
    if (!this.hub.agentSupports(agentId, AGENT_SECRET_CAPABILITY)) return false;
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { name: true, secretHash: true } });
    if (!agent || agent.secretHash) return false;
    const secret = randomBytes(32).toString('hex');
    const reply = await this.hub.requestFromAgent(agentId, AGENT_SECRET_EVENT, { secret });
    if (typeof reply !== 'object' || reply === null || (reply as { stored?: unknown }).stored !== true) return false;
    // A concurrent connection may have been issued one first: keep that one.
    const { count } = await this.prisma.agent.updateMany({ where: { id: agentId, secretHash: null }, data: { secretHash: sha256(secret) } });
    if (count === 0) return false;
    await this.audit.record({ userId: null, action: AUDIT_ACTIONS.agentIdentityIssued, entityType: 'Agent', entityId: agentId, details: { name: agent.name }, ipAddress });
    this.hub.notifyAgentsChanged();
    return true;
  }

  /**
   * Clears an agent's secret, e.g. after reinstalling it (the new installation has none): its
   * next connection is trusted and issued a new one. The current connection is closed.
   */
  async resetIdentity(id: number, actor: AuthUser, ipAddress: string): Promise<AdminAgentDto> {
    const agent = await this.prisma.agent.findUnique({ where: { id }, select: { name: true } });
    if (!agent) throw AppError.notFound('Agent not found');
    await this.prisma.agent.update({ where: { id }, data: { secretHash: null } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.agentIdentityReset, entityType: 'Agent', entityId: id, details: { name: agent.name }, ipAddress });
    this.hub.disconnectAgent(id);
    this.hub.notifyAgentsChanged();
    return this.adminEntry(id);
  }

  /** Who can own a workstation: active users (for the Agents page's owner picker). */
  async ownerCandidates(): Promise<{ id: number; username: string; name: string | null }[]> {
    const users = await this.prisma.user.findMany({ where: { isActive: true }, select: { id: true, username: true, firstName: true, lastName: true }, orderBy: { username: 'asc' } });
    return users.map((user) => ({ id: user.id, username: user.username, name: [user.firstName, user.lastName].filter(Boolean).join(' ') || null }));
  }

  private async adminEntry(id: number): Promise<AdminAgentDto> {
    const updated = (await this.adminList()).find((entry) => entry.id === id);
    if (!updated) throw AppError.notFound('Agent not found');
    return updated;
  }

  /** On server start nobody is connected yet. */
  async markAllOffline(): Promise<void> {
    await this.prisma.agent.updateMany({ where: { status: { not: 'Offline' } }, data: { status: 'Offline' } });
  }
}
