import {
  AGENT_TRIGGER_TYPES,
  parseTriggerConfig,
  TRIGGER_EVENTS,
  TRIGGER_INPUT,
  type AgentTrigger,
  type createTriggerRequestSchema,
  type MailTriggerConfig,
  type QueueTriggerConfig,
  type TriggerDto,
  type TriggerFireStatus,
  type TriggerType,
  type TriggerWithToken,
  type updateTriggerRequestSchema,
} from '@botream/shared';
import type { z } from 'zod';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { generateOpaqueToken, secretsMatch, sha256 } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { assertRobotTarget } from './agent-targets.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { ExecutionService } from './execution-service.js';
import type { VaultService } from './vault-service.js';

type CreateInput = z.output<typeof createTriggerRequestSchema>;
type UpdateInput = z.output<typeof updateTriggerRequestSchema>;

const TRIGGER_INCLUDE = {
  task: { select: { name: true } },
  agent: { select: { name: true } },
  agentGroup: { select: { name: true } },
  createdBy: { select: { username: true } },
  executions: { select: { id: true }, orderBy: { id: 'desc' }, take: 1 },
  _count: { select: { events: true } },
} satisfies Prisma.TriggerInclude;
type TriggerWithRelations = Prisma.TriggerGetPayload<{ include: typeof TRIGGER_INCLUDE }>;

/** How long an event waits for a free agent before it is dropped. */
export const QUEUE_LIMIT_MS = 60 * 60 * 1000;
/** Events kept per trigger while agents are busy (a folder filling with files, a mail flood). */
export const QUEUE_MAX = 1000;
const QUEUE_RETRY_MS = 10_000;
/** How long a started event's id is remembered, so a repeated report starts no second run. */
const OUTCOME_KEEP_MS = 10 * 60 * 1000;
/** A report still "being started" after this was cut short (e.g. the server stopped): it may be tried again. */
const PENDING_STALE_MS = 2 * 60 * 1000;
/** Outcomes of waiting events whose row vanished some other way are cleaned up after this. */
const OUTCOME_ABANDONED_MS = 2 * QUEUE_LIMIT_MS;
/** How long a server may take to start a waiting event it claimed before another server may try it. */
const CLAIM_MS = 5 * 60 * 1000;

/** Runs of a queue trigger that count as going. */
const ACTIVE_RUN_STATUSES = ['Pending', 'Running'];

/** A waiting event being started again (its TriggerEvent row). */
interface QueuedEvent {
  rowId: number;
  at: number;
  /** The agent's id of the event, whose outcome is kept up to date. */
  eventId: string | null;
}

export interface FireResult {
  status: TriggerFireStatus;
  executionId?: string;
  message: string;
}

function parseRecord(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Approved, active robot agents (and agents too old to report their mode) watch their triggers. */
function watchesTriggers(agent: { approvalStatus: string; isActive: boolean; unattended: boolean | null }): boolean {
  return agent.approvalStatus === 'Approved' && agent.isActive && agent.unattended !== false;
}

/** `Ctrl + Shift+F9` and `ctrl+shift+f9` are the same combination. */
function normalizeKeys(keys: string): string {
  return keys.toLowerCase().replace(/\s/g, '').replace('control', 'ctrl');
}

/**
 * Event triggers: their definitions, the agents that watch them (kept in sync over the socket), the
 * webhook endpoint, and starting runs when events happen. An event that finds no free agent waits
 * in the TriggerEvent table (so it survives a restart) and is retried, for up to an hour.
 */
export class TriggerService {
  private timer: NodeJS.Timeout | null = null;
  private draining = false;
  private checkingQueues = false;
  private queueRecheck = false;
  /** Queues that got items (or had items put back by hand) since the last check. */
  private readonly nudgedQueues = new Set<number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly executions: ExecutionService,
    private readonly vaults: VaultService,
    private readonly audit: AuditService,
  ) {}

  /** Retries queued events and checks the queues of queue triggers every few seconds. */
  start(intervalMs = QUEUE_RETRY_MS, onError: (error: unknown) => void = () => undefined): void {
    // A failed round (e.g. the database briefly unreachable) keeps its events for the next one.
    this.timer ??= setInterval(() => {
      void this.drainQueues().catch(onError);
      void this.checkQueueTriggers().catch(onError);
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async list(): Promise<TriggerDto[]> {
    return (await this.prisma.trigger.findMany({ include: TRIGGER_INCLUDE, orderBy: { name: 'asc' } })).map((trigger) => this.toDto(trigger));
  }

  async get(id: number): Promise<TriggerDto> {
    return this.toDto(await this.getOrThrow(id));
  }

  async create(input: CreateInput, actor: AuthUser, ipAddress: string): Promise<TriggerWithToken> {
    const config = await this.checkDefinition(input.type, input.taskId, input.agentId ?? null, input.agentGroupId ?? null, input.config, actor);
    const token = input.type === 'webhook' ? generateOpaqueToken(24) : null;
    const trigger = await this.prisma.trigger.create({
      data: {
        name: input.name,
        type: input.type,
        taskId: input.taskId,
        agentId: input.agentId ?? null,
        agentGroupId: input.agentGroupId ?? null,
        configJson: JSON.stringify(config),
        inputValuesJson: JSON.stringify(input.inputs ?? {}),
        webhookTokenHash: token ? sha256(token) : null,
        isActive: input.isActive,
        createdById: actor.id,
      },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.triggerCreate, entityType: 'Trigger', entityId: trigger.id, details: { name: trigger.name, type: trigger.type, taskId: trigger.taskId }, ipAddress });
    await this.syncAgents([trigger.agentId]);
    await this.queueTriggerChanged(trigger.type, config);
    return { trigger: await this.get(trigger.id), webhookToken: token };
  }

  async update(id: number, input: UpdateInput, actor: AuthUser, ipAddress: string): Promise<TriggerDto> {
    const existing = await this.getOrThrow(id);
    const taskId = input.taskId ?? existing.taskId;
    const agentId = input.agentId !== undefined ? input.agentId : existing.agentId;
    const agentGroupId = input.agentGroupId !== undefined ? input.agentGroupId : existing.agentGroupId;
    const config = await this.checkDefinition(existing.type as TriggerType, taskId, agentId, agentGroupId, input.config ?? parseRecord(existing.configJson), actor, id);
    // Runs (and a mail trigger's mailbox) use the trigger's owner's vault access: whoever changes what it runs becomes the owner.
    const definitionChanged =
      taskId !== existing.taskId ||
      agentId !== existing.agentId ||
      agentGroupId !== existing.agentGroupId ||
      JSON.stringify(config) !== JSON.stringify(parseRecord(existing.configJson)) ||
      (input.inputs !== undefined && JSON.stringify(input.inputs) !== JSON.stringify(parseRecord(existing.inputValuesJson)));
    const ownerChanged = definitionChanged && existing.createdById !== actor.id;
    const updated = await this.prisma.trigger.updateMany({
      where: { id },
      data: {
        ...(ownerChanged ? { createdById: actor.id } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        taskId,
        agentId,
        agentGroupId,
        configJson: JSON.stringify(config),
        ...(input.inputs !== undefined ? { inputValuesJson: JSON.stringify(input.inputs) } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        // A changed definition starts with a clean slate (renaming or switching it off keeps the history).
        ...(input.config !== undefined || input.taskId !== undefined || input.agentId !== undefined || input.agentGroupId !== undefined ? { lastStatus: null, lastMessage: null } : {}),
      },
    });
    // Deleted meanwhile.
    if (updated.count === 0) throw AppError.notFound('Trigger not found');
    // A trigger switched off drops the events still waiting.
    if (input.isActive === false) {
      await this.prisma.triggerEvent.deleteMany({ where: { triggerId: id } });
      await this.prisma.triggerEventOutcome.deleteMany({ where: { triggerId: id, status: 'Queued' } });
    }
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.triggerUpdate,
      entityType: 'Trigger',
      entityId: id,
      details: { changedFields: Object.keys(input), ...(ownerChanged ? { ownerChanged: { from: existing.createdById, to: actor.id } } : {}) },
      ipAddress,
    });
    await this.syncAgents([existing.agentId, agentId]);
    if (definitionChanged || input.isActive === true) await this.queueTriggerChanged(existing.type, config);
    return this.get(id);
  }

  /** Past executions keep their history; they just lose the link to the trigger. Waiting events go with it (cascade). */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const trigger = await this.getOrThrow(id);
    await this.prisma.trigger.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.triggerDelete, entityType: 'Trigger', entityId: id, details: { name: trigger.name, type: trigger.type }, ipAddress });
    await this.syncAgents([trigger.agentId]);
  }

  /** A new webhook token; the old one stops working at once. */
  async renewToken(id: number, actor: AuthUser, ipAddress: string): Promise<TriggerWithToken> {
    const trigger = await this.getOrThrow(id);
    if (trigger.type !== 'webhook') throw AppError.badRequest('Only webhook triggers have a token');
    const token = generateOpaqueToken(24);
    // Whoever holds the token can start runs with the owner's vault access, so the one renewing it becomes the owner.
    const ownerChanged = trigger.createdById !== actor.id;
    const updated = await this.prisma.trigger.updateMany({ where: { id }, data: { webhookTokenHash: sha256(token), createdById: actor.id } });
    if (updated.count === 0) throw AppError.notFound('Trigger not found');
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.triggerTokenRenew,
      entityType: 'Trigger',
      entityId: id,
      details: { name: trigger.name, ...(ownerChanged ? { ownerChanged: { from: trigger.createdById, to: actor.id } } : {}) },
      ipAddress,
    });
    return { trigger: await this.get(id), webhookToken: token };
  }

  // ─── Events ─────────────────────────────────────────────────────────

  /** `POST /api/hooks/:id`: the token must match; anything else looks like a trigger that does not exist. */
  async fireWebhook(id: number, token: string | undefined, data: Record<string, unknown>): Promise<FireResult> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id }, select: { type: true, webhookTokenHash: true, isActive: true } });
    if (!trigger || trigger.type !== 'webhook' || !trigger.webhookTokenHash || !token || !secretsMatch(trigger.webhookTokenHash, sha256(token))) {
      throw AppError.notFound('Trigger not found');
    }
    if (!trigger.isActive) throw AppError.conflict('The trigger is turned off');
    return this.fire(id, data);
  }

  /** An agent reports an event of a trigger it watches. */
  async fireFromAgent(agentId: number, triggerId: number, data: Record<string, unknown>, eventId?: string): Promise<FireResult> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id: triggerId }, select: { agentId: true, isActive: true, type: true } });
    if (!trigger || trigger.agentId !== agentId || !(AGENT_TRIGGER_TYPES as readonly string[]).includes(trigger.type)) throw AppError.notFound('Trigger not found');
    if (!trigger.isActive) throw AppError.conflict('The trigger is turned off');
    if (eventId === undefined) return this.fire(triggerId, data);
    // The agent repeats an event whose acknowledgement it did not get (also across a server
    // restart): it gets the first outcome again instead of a second run.
    const known = await this.knownEvent(triggerId, eventId);
    if (known) return known;
    // Waiting from a report made before outcomes were recorded.
    if (await this.prisma.triggerEvent.findFirst({ where: { triggerId, eventId }, select: { id: true } })) return { status: 'Queued', message: 'Waiting for a free agent' };
    // The unique key lets one of two reports arriving at once start the run.
    if (!(await this.reserveEvent(triggerId, eventId))) return (await this.knownEvent(triggerId, eventId)) ?? { status: 'Queued', message: 'This event is already being started' };
    try {
      return await this.fire(triggerId, data, undefined, eventId);
    } catch (error) {
      // Not started: the agent may report it again.
      await this.prisma.triggerEventOutcome.deleteMany({ where: { triggerId, eventId } }).catch(() => undefined);
      throw error;
    }
  }

  /** The recorded outcome of a reported event, or null when it may be started (unknown, expired, or cut short). */
  private async knownEvent(triggerId: number, eventId: string): Promise<FireResult | null> {
    const outcome = await this.prisma.triggerEventOutcome.findUnique({ where: { triggerId_eventId: { triggerId, eventId } } });
    if (!outcome) return null;
    const age = Date.now() - outcome.at.getTime();
    const expired = outcome.status === 'Pending' ? age > PENDING_STALE_MS : outcome.status === 'Started' ? age > OUTCOME_KEEP_MS : age > OUTCOME_ABANDONED_MS;
    if (expired) {
      // Only this row (another report may have replaced it meanwhile).
      await this.prisma.triggerEventOutcome.deleteMany({ where: { id: outcome.id, at: outcome.at } });
      return null;
    }
    if (outcome.status === 'Pending') return { status: 'Queued', message: 'This event is already being started' };
    return { status: outcome.status as TriggerFireStatus, ...(outcome.executionId ? { executionId: outcome.executionId } : {}), message: outcome.message };
  }

  /** Whether this report may start the event (false: another report holds it). */
  private async reserveEvent(triggerId: number, eventId: string): Promise<boolean> {
    try {
      await this.prisma.triggerEventOutcome.create({ data: { triggerId, eventId, status: 'Pending', message: 'Being started', at: new Date() } });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
      throw error;
    }
  }

  /** Keeps a reported event's outcome: Started and Queued are remembered, a failed event may be reported again. */
  private async recordOutcome(triggerId: number, eventId: string, result: FireResult): Promise<void> {
    const where = { triggerId, eventId };
    if (result.status === 'Failed') await this.prisma.triggerEventOutcome.deleteMany({ where });
    else await this.prisma.triggerEventOutcome.updateMany({ where, data: { status: result.status, executionId: result.executionId ?? null, message: result.message.slice(0, 500), at: new Date() } });
  }

  /**
   * Starts the task (or queues the event when no agent is free) and records the outcome. `queued`:
   * a waiting event started again, whose row is removed once it started or failed.
   */
  async fire(triggerId: number, data: Record<string, unknown>, queued?: QueuedEvent, eventId?: string): Promise<FireResult> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id: triggerId }, include: { task: { select: { isActive: true, currentVersionId: true } } } });
    // Deleted (its waiting events went with it), or switched off while the event waited.
    if (!trigger) return { status: 'Failed', message: 'The trigger was deleted' };
    const reported = eventId ?? queued?.eventId ?? null;
    if (!trigger.isActive) {
      if (queued) await this.prisma.triggerEvent.deleteMany({ where: { id: queued.rowId } });
      const off: FireResult = { status: 'Failed', message: 'The trigger is turned off' };
      if (reported) await this.recordOutcome(triggerId, reported, off);
      return off;
    }
    let result: FireResult;
    if (!trigger.task.isActive || !trigger.task.currentVersionId) {
      result = { status: 'Failed', message: trigger.task.isActive ? 'The task has never been pushed' : 'The task has been deleted' };
    } else {
      try {
        const execution = await this.executions.startForTrigger({
          id: trigger.id,
          taskId: trigger.taskId,
          agentId: trigger.agentId,
          agentGroupId: trigger.agentGroupId,
          inputs: { ...parseRecord(trigger.inputValuesJson), [TRIGGER_INPUT]: data },
          createdById: trigger.createdById,
        });
        result = { status: 'Started', executionId: execution.id, message: `Started on ${execution.agentName}` };
      } catch (error) {
        // Busy or offline agents: the event waits for one.
        if (error instanceof AppError && error.statusCode === 409) {
          result = queued ? this.stillWaiting(queued, error.message) : await this.enqueue(triggerId, data, eventId, error.message);
        } else {
          result = { status: 'Failed', message: error instanceof Error ? error.message : 'The run could not start' };
        }
      }
    }
    // A waiting event keeps its row while it still waits and leaves the queue once it started or failed.
    if (queued) {
      if (result.status === 'Queued') await this.prisma.triggerEvent.updateMany({ where: { id: queued.rowId }, data: { claimedUntil: null } });
      else await this.prisma.triggerEvent.deleteMany({ where: { id: queued.rowId } });
    }
    if (reported) await this.recordOutcome(triggerId, reported, result);
    // updateMany: the trigger may have been deleted while the run was starting.
    await this.prisma.trigger.updateMany({
      where: { id: triggerId },
      data: {
        lastFiredAt: new Date(),
        lastStatus: result.status,
        lastMessage: result.message.slice(0, 500),
        ...(result.status === 'Started' ? { fireCount: { increment: 1 } } : {}),
      },
    });
    return result;
  }

  /** A new event waits in the table (rows keep their order by id). */
  private async enqueue(triggerId: number, data: Record<string, unknown>, eventId: string | undefined, reason: string): Promise<FireResult> {
    if ((await this.prisma.triggerEvent.count({ where: { triggerId } })) >= QUEUE_MAX) return { status: 'Failed', message: `Dropped: ${QUEUE_MAX} events are already waiting (${reason})` };
    await this.prisma.triggerEvent.create({ data: { triggerId, dataJson: JSON.stringify(data), eventId: eventId ?? null, queuedAt: new Date() } });
    return { status: 'Queued', message: `Waiting for a free agent: ${reason}` };
  }

  /** A waiting event that still finds no free agent keeps its place, for up to an hour. */
  private stillWaiting(queued: QueuedEvent, reason: string): FireResult {
    if (Date.now() - queued.at > QUEUE_LIMIT_MS) return { status: 'Failed', message: `Dropped: no agent was free for an hour (${reason})` };
    return { status: 'Queued', message: `Waiting for a free agent: ${reason}` };
  }

  /**
   * Starts waiting events, oldest first per trigger, while agents are free. A server claims an
   * event (claimedUntil) before starting it, and leaves a trigger alone while another server has
   * one of its events claimed, so with two servers on one database every event starts once and in order.
   */
  async drainQueues(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      await this.forgetOldOutcomes();
      const triggers = await this.prisma.triggerEvent.groupBy({ by: ['triggerId'] });
      for (const { triggerId } of triggers) {
        for (;;) {
          const now = new Date();
          const row = await this.prisma.triggerEvent.findFirst({ where: { triggerId }, orderBy: { id: 'asc' } });
          if (!row || (row.claimedUntil && row.claimedUntil > now)) break;
          const claimed = await this.prisma.triggerEvent.updateMany({
            where: { id: row.id, OR: [{ claimedUntil: null }, { claimedUntil: { lte: now } }] },
            data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
          });
          if (claimed.count === 0) break;
          const queued: QueuedEvent = { rowId: row.id, at: row.queuedAt.getTime(), eventId: row.eventId };
          const result = await this.fire(triggerId, parseRecord(row.dataJson), queued).catch(async (error: unknown) => {
            // Tried again in the next round.
            await this.prisma.triggerEvent.updateMany({ where: { id: row.id }, data: { claimedUntil: null } }).catch(() => undefined);
            throw error;
          });
          // Queued again: no agent is free for this trigger now.
          if (result.status === 'Queued') break;
        }
      }
    } finally {
      this.draining = false;
    }
  }

  /** Outcomes nobody will ask for again (each repeat also checks the age itself). */
  private async forgetOldOutcomes(): Promise<void> {
    const now = Date.now();
    await this.prisma.triggerEventOutcome.deleteMany({
      where: {
        OR: [
          { status: 'Started', at: { lt: new Date(now - OUTCOME_KEEP_MS) } },
          { status: 'Pending', at: { lt: new Date(now - PENDING_STALE_MS) } },
          { at: { lt: new Date(now - OUTCOME_ABANDONED_MS) } },
        ],
      },
    });
  }

  // ─── Queue triggers ─────────────────────────────────────────────────

  /** Items were added to a queue, or put back by hand: its triggers check it at once. */
  queueItemsAvailable(queueId: number): Promise<void> {
    this.nudgedQueues.add(queueId);
    return this.checkQueueTriggers();
  }

  /**
   * Queue triggers: while a trigger's queue has new items and fewer than its `maxRuns` runs are
   * going, one more run starts (at most one per trigger and check, and only while more items wait
   * than runs are going, so runs ramp up as the first ones take items). Checked when items arrive,
   * when a run ends, when an agent becomes free, and every few seconds. A run that took no item
   * stops the restarts until new items arrive, so a task that does not work the queue is not
   * started over and over.
   */
  async checkQueueTriggers(): Promise<void> {
    if (this.checkingQueues) {
      this.queueRecheck = true;
      return;
    }
    this.checkingQueues = true;
    try {
      do {
        this.queueRecheck = false;
        const nudged = new Set(this.nudgedQueues);
        this.nudgedQueues.clear();
        const triggers = await this.prisma.trigger.findMany({ where: { type: 'queue', isActive: true }, select: { id: true, configJson: true, lastFiredAt: true, lastStatus: true, lastMessage: true }, orderBy: { id: 'asc' } });
        for (const trigger of triggers) await this.checkQueueTrigger(trigger, nudged);
      } while (this.queueRecheck);
    } finally {
      this.checkingQueues = false;
    }
  }

  private async checkQueueTrigger(
    trigger: { id: number; configJson: string; lastFiredAt: Date | null; lastStatus: string | null; lastMessage: string | null },
    nudged: ReadonlySet<number>,
  ): Promise<void> {
    const config = parseRecord(trigger.configJson) as Partial<QueueTriggerConfig>;
    const name = String(config.queue ?? '');
    const queue = await this.prisma.workQueue.findUnique({ where: { name }, select: { id: true } });
    if (!queue) return this.noteQueueState(trigger, 'Failed', `Queue '${name}' not found`);
    const waiting = await this.prisma.workItem.count({ where: { queueId: queue.id, status: 'New' } });
    if (waiting === 0) return;
    const going = await this.prisma.execution.count({ where: { triggerId: trigger.id, status: { in: ACTIVE_RUN_STATUSES } } });
    if (going >= (config.maxRuns ?? 1) || waiting <= going) return;
    if (going === 0 && !nudged.has(queue.id) && !(await this.lastRunLeftWork(trigger.id, queue.id))) {
      return this.noteQueueState(trigger, 'Failed', 'The last run took no item from the queue: new items start the task again');
    }
    // With two servers on one database, only the one that moves lastFiredAt starts the run.
    const now = new Date();
    const claimed = await this.prisma.trigger.updateMany({ where: { id: trigger.id, isActive: true, lastFiredAt: trigger.lastFiredAt }, data: { lastFiredAt: now } });
    if (claimed.count === 0) return;
    await this.startQueueRun(trigger.id, { Queue: name, Waiting: waiting, ReceivedAt: now.toISOString() });
  }

  /**
   * Whether the queue may be worked again after the trigger's last run: there was none, it took
   * items (some may have been put back for a retry), or items arrived since it started.
   */
  private async lastRunLeftWork(triggerId: number, queueId: number): Promise<boolean> {
    const last = await this.prisma.execution.findFirst({ where: { triggerId }, orderBy: { id: 'desc' }, select: { id: true, createdAt: true } });
    if (!last) return true;
    if ((await this.prisma.workItem.count({ where: { executionId: last.id } })) > 0) return true;
    return (await this.prisma.workItem.count({ where: { queueId, status: 'New', createdAt: { gte: last.createdAt } } })) > 0;
  }

  /** Starts a run of a queue trigger; with no free agent the next check tries again (nothing waits in TriggerEvent). */
  private async startQueueRun(triggerId: number, data: Record<string, unknown>): Promise<void> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id: triggerId }, include: { task: { select: { isActive: true, currentVersionId: true } } } });
    if (!trigger?.isActive) return;
    let result: FireResult;
    if (!trigger.task.isActive || !trigger.task.currentVersionId) {
      result = { status: 'Failed', message: trigger.task.isActive ? 'The task has never been pushed' : 'The task has been deleted' };
    } else {
      try {
        const execution = await this.executions.startForTrigger({
          id: trigger.id,
          taskId: trigger.taskId,
          agentId: trigger.agentId,
          agentGroupId: trigger.agentGroupId,
          inputs: { ...parseRecord(trigger.inputValuesJson), [TRIGGER_INPUT]: data },
          createdById: trigger.createdById,
        });
        result = { status: 'Started', executionId: execution.id, message: `Started on ${execution.agentName}` };
      } catch (error) {
        if (error instanceof AppError && error.statusCode === 409) result = { status: 'Queued', message: `Waiting for a free agent: ${error.message}` };
        else result = { status: 'Failed', message: error instanceof Error ? error.message : 'The run could not start' };
      }
    }
    await this.prisma.trigger.updateMany({
      where: { id: triggerId },
      data: { lastStatus: result.status, lastMessage: result.message.slice(0, 500), ...(result.status === 'Started' ? { fireCount: { increment: 1 } } : {}) },
    });
  }

  /** A queue trigger set up, changed or switched on works the items already waiting. */
  private async queueTriggerChanged(type: string, config: object): Promise<void> {
    if (type !== 'queue') return;
    const queue = await this.prisma.workQueue.findUnique({ where: { name: (config as QueueTriggerConfig).queue }, select: { id: true } });
    if (queue) this.nudgedQueues.add(queue.id);
    await this.checkQueueTriggers();
  }

  /** Shows why a queue trigger does not start (written only when it changes). */
  private async noteQueueState(trigger: { id: number; lastStatus: string | null; lastMessage: string | null }, status: TriggerFireStatus, message: string): Promise<void> {
    if (trigger.lastStatus === status && trigger.lastMessage === message) return;
    await this.prisma.trigger.updateMany({ where: { id: trigger.id }, data: { lastStatus: status, lastMessage: message } });
  }

  // ─── Agents ─────────────────────────────────────────────────────────

  /** What an agent watches: its active file, mail and hotkey triggers. */
  async forAgent(agentId: number): Promise<AgentTrigger[]> {
    const triggers = await this.prisma.trigger.findMany({
      where: { agentId, isActive: true, type: { in: [...AGENT_TRIGGER_TYPES] } },
      select: { id: true, type: true, name: true, configJson: true },
      orderBy: { id: 'asc' },
    });
    return triggers.map((trigger) => ({ id: trigger.id, type: trigger.type as TriggerType, name: trigger.name, config: parseRecord(trigger.configJson) }));
  }

  /** Sends an agent its triggers (on connect and after every change); offline agents get them when they connect. */
  async syncAgent(agentId: number): Promise<void> {
    if (!this.hub.isAgentConnected(agentId)) return;
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { approvalStatus: true, isActive: true, unattended: true } });
    // Unapproved and deactivated agents watch nothing; neither do workstation agents, which triggered runs never go to.
    const triggers = agent && watchesTriggers(agent) ? await this.forAgent(agentId) : [];
    await this.hub.sendToAgent(agentId, TRIGGER_EVENTS.sync, { triggers });
  }

  private async syncAgents(agentIds: readonly (number | null)[]): Promise<void> {
    for (const agentId of new Set(agentIds)) if (agentId !== null) await this.syncAgent(agentId);
  }

  /** The mailbox password of a mail trigger, for the agent that watches it, with its creator's vault access. */
  async mailCredential(agentId: number, triggerId: number): Promise<{ username: string; password: string }> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id: triggerId } });
    if (!trigger || trigger.type !== 'mail' || trigger.agentId !== agentId || !trigger.isActive) throw AppError.notFound('Trigger not found');
    // Only an agent that may watch the trigger gets the mailbox password.
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId }, select: { approvalStatus: true, isActive: true, unattended: true } });
    if (!agent || !watchesTriggers(agent)) throw AppError.notFound('Trigger not found');
    const config = parseRecord(trigger.configJson) as Partial<MailTriggerConfig>;
    return this.vaults.resolveForUser(trigger.createdById, config.vault ?? '', config.credential ?? '', { triggerId, agentId });
  }

  /** A watcher could not start, or works again (which clears the problem): shown on the Triggers page. */
  async reportProblem(agentId: number, triggerId: number, message: string | null): Promise<void> {
    if (message) {
      await this.prisma.trigger.updateMany({ where: { id: triggerId, agentId }, data: { lastStatus: 'Failed', lastMessage: message.slice(0, 500) } });
    } else {
      await this.prisma.trigger.updateMany({ where: { id: triggerId, agentId, lastStatus: 'Failed' }, data: { lastStatus: null, lastMessage: null } });
    }
  }

  // ─── Helpers ────────────────────────────────────────────────────────

  private toDto(trigger: TriggerWithRelations): TriggerDto {
    return {
      id: trigger.id,
      name: trigger.name,
      type: trigger.type as TriggerType,
      taskId: trigger.taskId,
      taskName: trigger.task.name,
      agentId: trigger.agentId,
      agentName: trigger.agent?.name ?? null,
      agentGroupId: trigger.agentGroupId,
      agentGroupName: trigger.agentGroup?.name ?? null,
      config: parseRecord(trigger.configJson),
      inputs: parseRecord(trigger.inputValuesJson),
      isActive: trigger.isActive,
      webhookPath: trigger.type === 'webhook' ? `/api/hooks/${trigger.id}` : null,
      lastFiredAt: trigger.lastFiredAt?.toISOString() ?? null,
      lastStatus: trigger.lastStatus === 'Started' || trigger.lastStatus === 'Queued' || trigger.lastStatus === 'Failed' ? trigger.lastStatus : null,
      lastMessage: trigger.lastMessage,
      lastExecutionId: trigger.executions[0]?.id.toString() ?? null,
      fireCount: trigger.fireCount,
      queued: trigger._count.events,
      createdBy: trigger.createdBy.username,
      createdAt: trigger.createdAt.toISOString(),
    };
  }

  private async getOrThrow(id: number): Promise<TriggerWithRelations> {
    const trigger = await this.prisma.trigger.findUnique({ where: { id }, include: TRIGGER_INCLUDE });
    if (!trigger) throw AppError.notFound('Trigger not found');
    return trigger;
  }

  /** The task, where it runs and the type's settings; returns the config with its defaults. */
  private async checkDefinition(type: TriggerType, taskId: number, agentId: number | null, agentGroupId: number | null, rawConfig: unknown, actor: AuthUser, excludeId?: number): Promise<object> {
    const parsed = parseTriggerConfig(type, rawConfig);
    if ('issues' in parsed) throw AppError.badRequest(parsed.issues[0]!.message, parsed.issues);
    const task = await this.prisma.task.findFirst({ where: { id: taskId, isActive: true } });
    if (!task) throw AppError.notFound('Task not found');
    if (!task.currentVersionId) throw AppError.badRequest('Push the task first: triggers run its public version');
    const watched = (AGENT_TRIGGER_TYPES as readonly string[]).includes(type);
    if (watched && agentId === null) throw AppError.badRequest('Choose the agent that watches for the event (it also runs the task)');
    if (watched && agentGroupId !== null) throw AppError.badRequest('This trigger runs on the agent that watches; it cannot use a group');
    if (agentId !== null && agentGroupId !== null) throw AppError.badRequest('Choose an agent or an agent group, not both');
    if (agentId !== null && !(await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } }))) throw AppError.notFound('Agent not found');
    if (agentGroupId !== null && !(await this.prisma.agentGroup.findUnique({ where: { id: agentGroupId } }))) throw AppError.notFound('Agent group not found');
    await assertRobotTarget(this.prisma, agentId, agentGroupId, 'Triggers');
    if (type === 'hotkey') {
      const keys = normalizeKeys((parsed.config as { keys: string }).keys);
      const others = await this.prisma.trigger.findMany({ where: { type: 'hotkey', agentId, isActive: true, ...(excludeId ? { id: { not: excludeId } } : {}) }, select: { configJson: true, name: true } });
      const clash = others.find((other) => normalizeKeys(String(parseRecord(other.configJson).keys ?? '')) === keys);
      if (clash) throw AppError.conflict(`'${clash.name}' already uses this key combination on the agent`);
    }
    if (type === 'queue') {
      const { queue } = parsed.config as QueueTriggerConfig;
      if (!(await this.prisma.workQueue.findUnique({ where: { name: queue }, select: { id: true } }))) {
        throw AppError.badRequest(`Queue '${queue}' not found`, [{ path: 'config.queue', message: 'Queue not found' }]);
      }
    }
    if (type === 'mail') {
      // The agent reads the mailbox with the vault access of whoever sets the trigger up.
      const { vault } = parsed.config as MailTriggerConfig;
      const visible = await this.vaults.list(actor);
      if (!visible.some((candidate) => candidate.name === vault)) throw AppError.badRequest(`Vault '${vault}' not found`, [{ path: 'config.vault', message: 'Vault not found' }]);
    }
    return parsed.config;
  }

}
