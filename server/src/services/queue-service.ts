import {
  QUEUE_SLA_DAYS,
  workItemSla,
  type AddWorkItem,
  type AddWorkItemResult,
  type CreateWorkQueueRequest,
  type ListWorkItemsQuery,
  type PaginatedWorkItems,
  type QueueRequestPayload,
  type UpdateWorkQueueRequest,
  type WorkItemDto,
  type WorkItemStatus,
  type WorkQueueDto,
} from '@botream/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { can } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

const QUEUE_INCLUDE = { createdBy: { select: { username: true } } } satisfies Prisma.WorkQueueInclude;
type QueueWithCreator = Prisma.WorkQueueGetPayload<{ include: typeof QUEUE_INCLUDE }>;

type WorkItemRow = Prisma.WorkItemGetPayload<{ select: typeof ITEM_SELECT }>;
const ITEM_SELECT = {
  id: true,
  queueId: true,
  status: true,
  priority: true,
  reference: true,
  dataJson: true,
  resultJson: true,
  errorMessage: true,
  attempt: true,
  executionId: true,
  createdById: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  dueAt: true,
} satisfies Prisma.WorkItemSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Open statuses: an item in one of them past its deadline is overdue. */
const OPEN: WorkItemStatus[] = ['New', 'InProgress'];

/** An item that went past its deadline while still open, for the overdue email. */
export interface OverdueItem {
  id: string;
  queue: string;
  reference: string | null;
  status: WorkItemStatus;
  dueAt: Date;
}

/** Statuses an item with the same reference blocks a new one in (a failed one may be added again). */
const OPEN_OR_DONE: WorkItemStatus[] = ['New', 'InProgress', 'Completed'];
const EMPTY_COUNTS = (): WorkQueueDto['counts'] => ({ New: 0, InProgress: 0, Completed: 0, Failed: 0 });

function parseJson(json: string | null): unknown {
  if (json === null) return null;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return json;
  }
}

function toItemDto(item: WorkItemRow, creators: ReadonlyMap<number, string> = new Map()): WorkItemDto {
  return {
    id: item.id.toString(),
    queueId: item.queueId,
    status: item.status as WorkItemStatus,
    priority: item.priority,
    reference: item.reference,
    data: parseJson(item.dataJson),
    result: parseJson(item.resultJson),
    errorMessage: item.errorMessage,
    attempt: item.attempt,
    executionId: item.executionId?.toString() ?? null,
    createdBy: item.createdById === null ? null : (creators.get(item.createdById) ?? null),
    createdAt: item.createdAt.toISOString(),
    startedAt: item.startedAt?.toISOString() ?? null,
    completedAt: item.completedAt?.toISOString() ?? null,
    dueAt: item.dueAt?.toISOString() ?? null,
    sla: workItemSla({ status: item.status as WorkItemStatus, dueAt: item.dueAt, completedAt: item.completedAt }),
  };
}

/**
 * Work queues: items added by tasks or people, taken by tasks one at a time (highest priority,
 * earliest deadline, oldest first), completed or failed with retries. Items a run was processing
 * when it ended go back to the queue. Items may have a deadline (SLA): their own or the queue's.
 */
export class QueueService {
  private readonly availableListeners: ((queueId: number) => void)[] = [];

  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  /** Called when items are added to a queue or a failed one is put back by hand (queue triggers). */
  onItemsAvailable(listener: (queueId: number) => void): void {
    this.availableListeners.push(listener);
  }

  private itemsAvailable(queueId: number): void {
    for (const listener of this.availableListeners) listener(queueId);
  }

  // ─── Queues ─────────────────────────────────────────────────────────

  async list(): Promise<WorkQueueDto[]> {
    const [queues, counts, deadlines] = await Promise.all([
      this.prisma.workQueue.findMany({ include: QUEUE_INCLUDE, orderBy: { name: 'asc' } }),
      this.prisma.workItem.groupBy({ by: ['queueId', 'status'], _count: { _all: true } }),
      this.deadlines(),
    ]);
    const byQueue = new Map<number, WorkQueueDto['counts']>();
    for (const row of counts) {
      const entry = byQueue.get(row.queueId) ?? EMPTY_COUNTS();
      entry[row.status as WorkItemStatus] = row._count._all;
      byQueue.set(row.queueId, entry);
    }
    return queues.map((queue) => this.toDto(queue, byQueue.get(queue.id) ?? EMPTY_COUNTS(), deadlines.get(queue.id)));
  }

  async get(id: number): Promise<WorkQueueDto> {
    const queue = await this.prisma.workQueue.findUnique({ where: { id }, include: QUEUE_INCLUDE });
    if (!queue) throw AppError.notFound('Queue not found');
    return this.toDto(queue, await this.counts(id), (await this.deadlines(id)).get(id));
  }

  /**
   * Items open past their deadline, and items with a deadline that ended in the last
   * QUEUE_SLA_DAYS days: completed by the deadline (met) or late or failed (missed). Per queue.
   */
  private async deadlines(queueId?: number): Promise<Map<number, { overdue: number; met: number; missed: number }>> {
    const now = new Date();
    const scope = queueId === undefined ? {} : { queueId };
    const since = new Date(now.getTime() - QUEUE_SLA_DAYS * DAY_MS);
    const [overdue, met, ended] = await Promise.all([
      this.prisma.workItem.groupBy({ by: ['queueId'], where: { ...scope, status: { in: OPEN }, dueAt: { lt: now } }, _count: { _all: true } }),
      this.prisma.workItem.groupBy({
        by: ['queueId'],
        where: { ...scope, status: 'Completed', dueAt: { not: null }, completedAt: { gte: since, lte: this.prisma.workItem.fields.dueAt } },
        _count: { _all: true },
      }),
      this.prisma.workItem.groupBy({ by: ['queueId'], where: { ...scope, status: { in: ['Completed', 'Failed'] }, dueAt: { not: null }, completedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    const figures = new Map<number, { overdue: number; met: number; missed: number }>();
    const entry = (id: number) => figures.get(id) ?? figures.set(id, { overdue: 0, met: 0, missed: 0 }).get(id)!;
    for (const row of overdue) entry(row.queueId).overdue = row._count._all;
    for (const row of met) entry(row.queueId).met = row._count._all;
    for (const row of ended) entry(row.queueId).missed = row._count._all - entry(row.queueId).met;
    return figures;
  }

  async create(request: CreateWorkQueueRequest, actor: AuthUser, ipAddress: string): Promise<WorkQueueDto> {
    this.requireManager(actor);
    if (await this.prisma.workQueue.findUnique({ where: { name: request.name } })) throw AppError.conflict(`A queue named '${request.name}' already exists`);
    const queue = await this.prisma.workQueue.create({
      data: { name: request.name, description: request.description || null, maxRetries: request.maxRetries ?? 0, slaMinutes: request.slaMinutes ?? null, createdById: actor.id },
      include: QUEUE_INCLUDE,
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.queueCreate, entityType: 'WorkQueue', entityId: queue.id, details: { name: queue.name }, ipAddress });
    return this.toDto(queue, EMPTY_COUNTS());
  }

  async update(id: number, request: UpdateWorkQueueRequest, actor: AuthUser, ipAddress: string): Promise<WorkQueueDto> {
    this.requireManager(actor);
    const existing = await this.prisma.workQueue.findUnique({ where: { id } });
    if (!existing) throw AppError.notFound('Queue not found');
    if (request.name && request.name !== existing.name && (await this.prisma.workQueue.findUnique({ where: { name: request.name } }))) {
      throw AppError.conflict(`A queue named '${request.name}' already exists`);
    }
    const queue = await this.prisma.workQueue.update({
      where: { id },
      data: {
        ...(request.name !== undefined ? { name: request.name } : {}),
        ...(request.description !== undefined ? { description: request.description || null } : {}),
        ...(request.maxRetries !== undefined ? { maxRetries: request.maxRetries } : {}),
        ...(request.slaMinutes !== undefined ? { slaMinutes: request.slaMinutes } : {}),
      },
      include: QUEUE_INCLUDE,
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.queueUpdate, entityType: 'WorkQueue', entityId: id, details: { name: queue.name }, ipAddress });
    return this.toDto(queue, await this.counts(id), (await this.deadlines(id)).get(id));
  }

  /** Deletes the queue with every item in it. */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    this.requireManager(actor);
    const queue = await this.prisma.workQueue.findUnique({ where: { id } });
    if (!queue) throw AppError.notFound('Queue not found');
    await this.prisma.workQueue.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.queueDelete, entityType: 'WorkQueue', entityId: id, details: { name: queue.name }, ipAddress });
  }

  // ─── Items (web UI) ─────────────────────────────────────────────────

  async items(queueId: number, query: ListWorkItemsQuery & { page: number; pageSize: number }): Promise<PaginatedWorkItems> {
    await this.get(queueId);
    const where: Prisma.WorkItemWhereInput = {
      queueId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { reference: { contains: query.search } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.workItem.count({ where }),
      this.prisma.workItem.findMany({ where, select: ITEM_SELECT, orderBy: { id: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
    ]);
    const creators = await this.creators(rows);
    return { items: rows.map((row) => toItemDto(row, creators)), total, page: query.page, pageSize: query.pageSize };
  }

  /** Adds items from the web UI or the API (a bulk load); the same reference is not added twice. */
  async addItems(queueId: number, items: readonly AddWorkItem[], actor: AuthUser): Promise<AddWorkItemResult[]> {
    this.requireManager(actor);
    const queue = await this.get(queueId);
    const results: AddWorkItemResult[] = [];
    for (const item of items) results.push(await this.addOne(queue, item, actor.id));
    if (results.some((result) => result.added)) this.itemsAvailable(queueId);
    return results;
  }

  /** A failed item goes back to the queue with a fresh set of retries. */
  async retryItem(queueId: number, itemId: string, actor: AuthUser): Promise<WorkItemDto> {
    this.requireManager(actor);
    const updated = await this.prisma.workItem.updateMany({
      where: { id: BigInt(itemId), queueId, status: 'Failed' },
      data: { status: 'New', attempt: 0, errorMessage: null, executionId: null, startedAt: null, completedAt: null },
    });
    if (updated.count === 0) throw AppError.conflict('Only failed items can be retried');
    this.itemsAvailable(queueId);
    return this.item(itemId);
  }

  async deleteItem(queueId: number, itemId: string, actor: AuthUser): Promise<void> {
    this.requireManager(actor);
    const deleted = await this.prisma.workItem.deleteMany({ where: { id: BigInt(itemId), queueId, status: { not: 'InProgress' } } });
    if (deleted.count === 0) throw AppError.conflict('The item does not exist or is being processed');
  }

  // ─── Items (agents) ─────────────────────────────────────────────────

  /**
   * A `queue` command of a running execution. The agent must be the one running the execution;
   * complete/fail only touch the item that execution took.
   */
  async handleAgentRequest(agentId: number, payload: QueueRequestPayload): Promise<unknown> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId, status: { in: ['Pending', 'Running'] } }, select: { id: true, triggeredById: true } });
    if (!execution) throw AppError.forbidden('The execution is not running on this agent');

    switch (payload.action) {
      case 'add': {
        const queue = await this.byName(payload.queue);
        const added = await this.addOne(queue, payload.item, execution.triggeredById);
        if (added.added) this.itemsAvailable(queue.id);
        return added;
      }
      case 'next': {
        const queue = await this.byName(payload.queue);
        return { item: await this.takeNext(queue.id, execution.id) };
      }
      case 'complete': {
        const updated = await this.prisma.workItem.updateMany({
          where: { id: BigInt(payload.itemId), executionId: execution.id, status: 'InProgress' },
          data: { status: 'Completed', completedAt: new Date(), resultJson: payload.result === undefined ? null : JSON.stringify(payload.result), errorMessage: null },
        });
        if (updated.count === 0) throw AppError.conflict(`Item ${payload.itemId} is not being processed by this run`);
        return {};
      }
      case 'fail': {
        const item = await this.prisma.workItem.findFirst({ where: { id: BigInt(payload.itemId), executionId: execution.id, status: 'InProgress' }, include: { queue: { select: { maxRetries: true } } } });
        if (!item) throw AppError.conflict(`Item ${payload.itemId} is not being processed by this run`);
        // A business error (bad data) is final; retries are for technical failures.
        const retry = payload.retry !== false && item.attempt <= item.queue.maxRetries;
        await this.prisma.workItem.update({
          where: { id: item.id },
          data: { status: retry ? 'New' : 'Failed', errorMessage: payload.reason, completedAt: retry ? null : new Date() },
        });
        return { retried: retry, attempt: item.attempt, maxRetries: item.queue.maxRetries };
      }
      case 'count': {
        const queue = await this.byName(payload.queue);
        return { count: await this.prisma.workItem.count({ where: { queueId: queue.id, ...(payload.status ? { status: payload.status } : {}) } }) };
      }
    }
  }

  /** Items a run was processing when it ended go back to the queue (or fail when out of retries). */
  async releaseItems(executionId: string): Promise<void> {
    const stuck = await this.prisma.workItem.findMany({ where: { executionId: BigInt(executionId), status: 'InProgress' }, include: { queue: { select: { maxRetries: true } } } });
    for (const item of stuck) {
      const retry = item.attempt <= item.queue.maxRetries;
      await this.prisma.workItem.update({
        where: { id: item.id },
        data: { status: retry ? 'New' : 'Failed', errorMessage: 'The run ended before the item was completed', completedAt: retry ? null : new Date() },
      });
    }
  }

  /**
   * Open items that went past their deadline and were not reported yet, marked as reported
   * (each item is named in one overdue email). Oldest deadline first, up to `limit`.
   */
  async takeNewlyOverdue(now = new Date(), limit = 200): Promise<OverdueItem[]> {
    const rows = await this.prisma.workItem.findMany({
      where: { status: { in: OPEN }, dueAt: { lt: now }, overdueNotifiedAt: null },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, reference: true, status: true, dueAt: true, queue: { select: { name: true } } },
    });
    if (rows.length === 0) return [];
    await this.prisma.workItem.updateMany({ where: { id: { in: rows.map((row) => row.id) } }, data: { overdueNotifiedAt: now } });
    return rows.map((row) => ({ id: row.id.toString(), queue: row.queue.name, reference: row.reference, status: row.status as WorkItemStatus, dueAt: row.dueAt! }));
  }

  // ─── Internals ──────────────────────────────────────────────────────

  private requireManager(actor: AuthUser): void {
    // queues.manage creates queues and adds or changes items; everyone who runs tasks may look.
    if (!can(actor, 'queues.manage')) throw AppError.forbidden('You do not have permission to change queues');
  }

  private async byName(name: string) {
    const queue = await this.prisma.workQueue.findUnique({ where: { name } });
    if (!queue) throw AppError.notFound(`Queue '${name}' not found. Create it under Queues first`);
    return queue;
  }

  private async counts(queueId: number): Promise<WorkQueueDto['counts']> {
    const counts = EMPTY_COUNTS();
    for (const row of await this.prisma.workItem.groupBy({ by: ['status'], where: { queueId }, _count: { _all: true } })) {
      counts[row.status as WorkItemStatus] = row._count._all;
    }
    return counts;
  }

  private toDto(queue: QueueWithCreator, counts: WorkQueueDto['counts'], deadlines = { overdue: 0, met: 0, missed: 0 }): WorkQueueDto {
    return {
      id: queue.id,
      name: queue.name,
      description: queue.description,
      maxRetries: queue.maxRetries,
      slaMinutes: queue.slaMinutes,
      createdBy: queue.createdBy.username,
      createdAt: queue.createdAt.toISOString(),
      updatedAt: queue.updatedAt.toISOString(),
      counts,
      overdue: deadlines.overdue,
      sla: { met: deadlines.met, missed: deadlines.missed },
    };
  }

  private async item(itemId: string): Promise<WorkItemDto> {
    const row = await this.prisma.workItem.findUnique({ where: { id: BigInt(itemId) }, select: ITEM_SELECT });
    if (!row) throw AppError.notFound('Item not found');
    return toItemDto(row, await this.creators([row]));
  }

  private async creators(rows: readonly WorkItemRow[]): Promise<Map<number, string>> {
    const ids = [...new Set(rows.map((row) => row.createdById).filter((id): id is number => id !== null))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } });
    return new Map(users.map((user) => [user.id, user.username]));
  }

  /** The item's own deadline, else the queue's SLA from now, else none. */
  private async addOne(queue: { id: number; slaMinutes: number | null }, item: AddWorkItem, createdById: number | null): Promise<AddWorkItemResult> {
    const queueId = queue.id;
    const reference = item.reference?.trim() || null;
    if (reference) {
      const existing = await this.prisma.workItem.findFirst({ where: { queueId, reference, status: { in: OPEN_OR_DONE } }, select: { id: true } });
      if (existing) return { id: existing.id.toString(), added: false };
    }
    const dueAt = item.dueAt ? new Date(item.dueAt) : queue.slaMinutes ? new Date(Date.now() + queue.slaMinutes * 60_000) : null;
    const created = await this.prisma.workItem.create({
      data: { queueId, reference, priority: item.priority ?? 0, dataJson: JSON.stringify(item.data ?? null), createdById, dueAt },
      select: { id: true },
    });
    return { id: created.id.toString(), added: true };
  }

  /**
   * The next New item: highest priority, then the earliest deadline (items without one after
   * those with one), then the oldest. Two queries, as SQL Server sorts nulls first.
   */
  private async nextCandidate(queueId: number): Promise<{ id: bigint } | null> {
    const [withDeadline, without] = await Promise.all([
      this.prisma.workItem.findFirst({ where: { queueId, status: 'New', dueAt: { not: null } }, orderBy: [{ priority: 'desc' }, { dueAt: 'asc' }, { id: 'asc' }], select: { id: true, priority: true } }),
      this.prisma.workItem.findFirst({ where: { queueId, status: 'New', dueAt: null }, orderBy: [{ priority: 'desc' }, { id: 'asc' }], select: { id: true, priority: true } }),
    ]);
    if (!withDeadline || !without) return withDeadline ?? without;
    return without.priority > withDeadline.priority ? without : withDeadline;
  }

  /**
   * Claims the next New item (see nextCandidate) for the execution. Two agents asking at once
   * cannot take the same item: the claim is a conditional update, the loser asks again. Null
   * when the queue is empty.
   */
  private async takeNext(queueId: number, executionId: bigint): Promise<WorkItemDto | null> {
    for (let attempt = 0; attempt < 10; attempt++) {
      const candidate = await this.nextCandidate(queueId);
      if (!candidate) return null;
      const claimed = await this.prisma.workItem.updateMany({
        where: { id: candidate.id, status: 'New' },
        data: { status: 'InProgress', executionId, startedAt: new Date(), attempt: { increment: 1 } },
      });
      if (claimed.count === 1) return this.item(candidate.id.toString());
    }
    throw AppError.conflict('The queue is busy, try again');
  }
}
