import {
  checkHumanTaskValues,
  HUMAN_TASK_MAX_ATTACHMENT_BYTES,
  HUMAN_TASK_STATUSES,
  parseHumanTaskFields,
  type CompleteHumanTaskRequest,
  type HumanTaskDto,
  type HumanTaskField,
  type HumanTaskRequestPayload,
  type HumanTaskStatus,
  type HumanTaskValues,
} from '@botream/shared';
import type { HumanTask, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { isAdmin } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

const TASK_SELECT = {
  id: true,
  title: true,
  description: true,
  fieldsJson: true,
  valuesJson: true,
  outcomesJson: true,
  assigneesJson: true,
  status: true,
  outcome: true,
  resultJson: true,
  attachmentName: true,
  attachmentType: true,
  executionId: true,
  taskName: true,
  createdAt: true,
  dueAt: true,
  completedAt: true,
  completedBy: { select: { username: true } },
} as const;

type TaskRow = Omit<HumanTask, 'attachmentData' | 'cancelWithRun' | 'completedById'> & { completedBy: { username: string } | null };

/** Completed and closed tasks shown in the Inbox's history. */
const DONE_LIMIT = 200;

function parse<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

/** Values a task sends become form values: text, numbers, yyyy-MM-dd dates, booleans. */
function formValues(fields: readonly HumanTaskField[], values: Record<string, unknown> | undefined): HumanTaskValues {
  const result: HumanTaskValues = {};
  const lookup = new Map(Object.entries(values ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
  for (const field of fields) {
    const value = lookup.get(field.name.toLowerCase());
    if (value === undefined || value === null) result[field.name] = field.type === 'boolean' ? false : null;
    else if (field.type === 'boolean') result[field.name] = value === true || String(value).toLowerCase() === 'true';
    else if (field.type === 'number') result[field.name] = typeof value === 'number' ? value : Number.isFinite(Number(value)) ? Number(value) : String(value);
    else if (field.type === 'date') result[field.name] = String(value).slice(0, 10);
    else result[field.name] = typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
  return result;
}

/**
 * Human tasks (the Inbox). A running task creates one with `humantask`; people whose user name
 * or role it names (everyone, when it names nobody; Admins always) see it in the Inbox and
 * complete it with one of its buttons. The agent reads the outcome by polling.
 */
export class HumanTaskService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthUser, view: 'open' | 'done'): Promise<HumanTaskDto[]> {
    await this.expireDue();
    const rows = await this.prisma.humanTask.findMany({
      where: view === 'open' ? { status: 'Open' } : { status: { not: 'Open' } },
      select: TASK_SELECT,
      orderBy: view === 'open' ? { createdAt: 'asc' } : { completedAt: 'desc' },
      ...(view === 'done' ? { take: DONE_LIMIT * 3 } : {}),
    });
    const roleNames = await this.roleNames();
    const visible = rows.filter((row) => this.visibleTo(row, user, roleNames)).map((row) => this.toDto(row, user));
    return view === 'done' ? visible.slice(0, DONE_LIMIT) : visible;
  }

  async get(id: number, user: AuthUser): Promise<HumanTaskDto> {
    await this.expireDue();
    return this.toDto(await this.visibleOrThrow(id, user), user);
  }

  async attachment(id: number, user: AuthUser): Promise<{ name: string; contentType: string; data: Buffer }> {
    await this.visibleOrThrow(id, user);
    const row = await this.prisma.humanTask.findUniqueOrThrow({ where: { id }, select: { attachmentName: true, attachmentType: true, attachmentData: true } });
    if (!row.attachmentData) throw AppError.notFound('This task has no file');
    return { name: row.attachmentName ?? 'file', contentType: row.attachmentType ?? 'application/octet-stream', data: Buffer.from(row.attachmentData) };
  }

  async complete(id: number, user: AuthUser, request: CompleteHumanTaskRequest, ipAddress: string): Promise<HumanTaskDto> {
    await this.expireDue();
    const row = await this.visibleOrThrow(id, user);
    if (row.status !== 'Open') throw AppError.conflict(`This task is ${row.status.toLowerCase()} already`);
    const outcomes = parse<string[]>(row.outcomesJson, ['Done']);
    if (!outcomes.includes(request.outcome)) throw AppError.badRequest(`Choose one of: ${outcomes.join(', ')}`);
    const fields = parse<HumanTaskField[]>(row.fieldsJson, []);
    const checked = checkHumanTaskValues(fields, request.values, parse<HumanTaskValues>(row.valuesJson, {}));
    if ('error' in checked) throw AppError.badRequest(checked.error);

    // Only the first person to complete it wins.
    const updated = await this.prisma.humanTask.updateMany({
      where: { id, status: 'Open' },
      data: { status: 'Completed', outcome: request.outcome, resultJson: JSON.stringify(checked.values), completedAt: new Date(), completedById: user.id },
    });
    if (updated.count === 0) throw AppError.conflict('Someone else completed this task a moment ago');
    await this.audit.record({
      userId: user.id,
      action: AUDIT_ACTIONS.humanTaskComplete,
      entityType: 'HumanTask',
      entityId: id,
      // The field names only: values may be personal data.
      details: { title: row.title, outcome: request.outcome, fields: fields.map((field) => field.name), executionId: row.executionId?.toString() ?? null },
      ipAddress,
    });
    this.hub.notifyHumanTasksChanged();
    return this.get(id, user);
  }

  /** `humantask` of a run on this agent. */
  async handleAgentRequest(agentId: number, payload: HumanTaskRequestPayload): Promise<{ task: HumanTaskDto & { result: HumanTaskValues | null } }> {
    const execution = await this.prisma.execution.findFirst({
      where: { id: BigInt(payload.executionId), agentId, status: { in: ['Pending', 'Running'] } },
      select: { id: true, taskId: true, triggeredById: true, task: { select: { name: true } } },
    });
    if (!execution) throw AppError.forbidden('The execution is not running on this agent');
    switch (payload.action) {
      case 'create':
        return { task: await this.create(execution.id, execution.task.name, payload) };
      case 'get': {
        await this.expireDue();
        return { task: this.agentView(await this.rowForRun(payload.id, execution)) };
      }
      case 'cancel': {
        await this.rowForRun(payload.id, execution);
        const updated = await this.prisma.humanTask.updateMany({ where: { id: payload.id, status: 'Open' }, data: { status: 'Cancelled', completedAt: new Date() } });
        if (updated.count > 0) this.hub.notifyHumanTasksChanged();
        return { task: this.agentView(await this.rowOrThrow(payload.id)) };
      }
    }
  }

  /**
   * A human task a run may read or cancel: one created by a run of the same task or of the same
   * person (the run that waits for it, or a later one that picks it up). Others' look missing.
   */
  private async rowForRun(id: number, run: { id: bigint; taskId: number; triggeredById: number | null }): Promise<TaskRow> {
    const row = await this.rowOrThrow(id);
    if (row.executionId === run.id) return row;
    const creator = row.executionId
      ? await this.prisma.execution.findUnique({ where: { id: row.executionId }, select: { taskId: true, triggeredById: true } })
      : null;
    if (creator && (creator.taskId === run.taskId || (run.triggeredById !== null && creator.triggeredById === run.triggeredById))) return row;
    throw AppError.notFound(`Human task ${id} not found`);
  }

  /** A run ended: the tasks its humantask --action:ask left open go away. */
  async onExecutionFinished(executionId: string): Promise<void> {
    const cancelled = await this.prisma.humanTask.updateMany({
      where: { executionId: BigInt(executionId), status: 'Open', cancelWithRun: true },
      data: { status: 'Cancelled', completedAt: new Date() },
    });
    if (cancelled.count > 0) this.hub.notifyHumanTasksChanged();
  }

  private async create(executionId: bigint, taskName: string, payload: Extract<HumanTaskRequestPayload, { action: 'create' }>): Promise<HumanTaskDto & { result: HumanTaskValues | null }> {
    const parsed = parseHumanTaskFields(payload.fields, payload.required, payload.readonly);
    if ('error' in parsed) throw AppError.badRequest(parsed.error);
    let attachment: { attachmentName: string; attachmentType: string; attachmentData: Uint8Array<ArrayBuffer> } | undefined;
    if (payload.attachment) {
      const data = Buffer.from(payload.attachment.data, 'base64');
      if (data.length > HUMAN_TASK_MAX_ATTACHMENT_BYTES) throw AppError.badRequest(`The file is larger than ${HUMAN_TASK_MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`);
      attachment = { attachmentName: payload.attachment.name, attachmentType: payload.attachment.contentType, attachmentData: new Uint8Array(data) };
    }
    const outcomes = [...new Set(payload.outcomes?.length ? payload.outcomes : ['Done'])];
    const assignees = [...new Set(payload.assignees ?? [])];
    const row = await this.prisma.humanTask.create({
      data: {
        title: payload.title,
        description: payload.description?.trim() || null,
        fieldsJson: JSON.stringify(parsed.fields),
        valuesJson: JSON.stringify(formValues(parsed.fields, payload.values)),
        outcomesJson: JSON.stringify(outcomes),
        assigneesJson: assignees.length > 0 ? JSON.stringify(assignees) : null,
        cancelWithRun: payload.cancelWithRun ?? false,
        executionId,
        taskName,
        dueAt: payload.timeoutMinutes ? new Date(Date.now() + payload.timeoutMinutes * 60_000) : null,
        ...attachment,
      },
      select: TASK_SELECT,
    });
    this.hub.notifyHumanTasksChanged();
    return this.agentView(row);
  }

  /** Open tasks past their due time expire. */
  private async expireDue(): Promise<void> {
    const expired = await this.prisma.humanTask.updateMany({ where: { status: 'Open', dueAt: { lte: new Date() } }, data: { status: 'Expired', completedAt: new Date() } });
    if (expired.count > 0) this.hub.notifyHumanTasksChanged();
  }

  /**
   * Assignees name a user or a role: `user:<name>` and `role:<name>` say which; a bare name is the
   * role when a role has that name, else the user. So a user named like a role (e.g. an account
   * called "Finance") does not see that role's tasks unless they hold the role.
   */
  private visibleTo(row: Pick<TaskRow, 'assigneesJson'>, user: AuthUser, roleNames: ReadonlySet<string>): boolean {
    if (isAdmin(user)) return true;
    const assignees = parse<string[]>(row.assigneesJson, []);
    if (assignees.length === 0) return true;
    const username = user.username.toLowerCase();
    const roles = new Set(user.roles.map((role) => role.toLowerCase()));
    return assignees.some((entry) => {
      const assignee = entry.trim().toLowerCase();
      if (assignee.startsWith('user:')) return assignee.slice(5).trim() === username;
      if (assignee.startsWith('role:')) return roles.has(assignee.slice(5).trim());
      return roleNames.has(assignee) ? roles.has(assignee) : assignee === username;
    });
  }

  /** Every role's name in lower case (bare assignee names are roles when one has the name). */
  private async roleNames(): Promise<Set<string>> {
    return new Set((await this.prisma.role.findMany({ select: { name: true } })).map((role) => role.name.toLowerCase()));
  }

  private async rowOrThrow(id: number): Promise<TaskRow> {
    const row = await this.prisma.humanTask.findUnique({ where: { id }, select: TASK_SELECT });
    if (!row) throw AppError.notFound(`Human task ${id} not found`);
    return row;
  }

  private async visibleOrThrow(id: number, user: AuthUser): Promise<TaskRow> {
    const row = await this.prisma.humanTask.findUnique({ where: { id }, select: TASK_SELECT });
    // Tasks meant for others look like tasks that do not exist.
    if (!row || !this.visibleTo(row, user, await this.roleNames())) throw AppError.notFound('Task not found');
    return row;
  }

  private toDto(row: TaskRow, user: AuthUser | null): HumanTaskDto {
    const status = (HUMAN_TASK_STATUSES as readonly string[]).includes(row.status) ? (row.status as HumanTaskStatus) : 'Open';
    const values = status === 'Completed' ? parse<HumanTaskValues>(row.resultJson, {}) : parse<HumanTaskValues>(row.valuesJson, {});
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      taskName: row.taskName,
      executionId: row.executionId?.toString() ?? null,
      fields: parse<HumanTaskField[]>(row.fieldsJson, []),
      values,
      outcomes: parse<string[]>(row.outcomesJson, ['Done']),
      assignees: parse<string[]>(row.assigneesJson, []),
      status,
      outcome: row.outcome,
      attachment: row.attachmentName ? { name: row.attachmentName, contentType: row.attachmentType ?? 'application/octet-stream' } : null,
      createdAt: row.createdAt.toISOString(),
      dueAt: row.dueAt?.toISOString() ?? null,
      completedAt: row.completedAt?.toISOString() ?? null,
      completedBy: row.completedBy?.username ?? null,
      // Rows reach here for a user only when they may see them (list, get), so they may complete them.
      canComplete: status === 'Open' && user !== null,
    };
  }

  /** What the agent gets: the task and, once completed, the values entered. */
  private agentView(row: TaskRow): HumanTaskDto & { result: HumanTaskValues | null } {
    return { ...this.toDto(row, null), result: row.status === 'Completed' ? parse<HumanTaskValues>(row.resultJson, {}) : null };
  }
}
