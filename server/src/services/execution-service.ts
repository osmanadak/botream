import {
  AGENT_EVENTS,
  MONITOR_EVENTS,
  withCanonicalLineNumbers,
  withoutDisabled,
  withoutSteps,
  type AgentCompletePayload,
  type AgentLogPayload,
  type Command,
  type ExecuteTaskPayload,
  type ExecutionDto,
  type ExecutionLogDto,
  type ExecutionStatus,
  type PaginatedExecutions,
  type listExecutionsQuerySchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { SettingsService } from './settings-service.js';
import { parseStoredCommands } from './task-service.js';

type ListExecutionsInput = z.output<typeof listExecutionsQuerySchema>;

const EXECUTION_INCLUDE = {
  task: { select: { name: true } },
  taskVersion: { select: { versionNumber: true } },
  agent: { select: { name: true } },
  triggeredBy: { select: { username: true } },
  schedule: { select: { name: true } },
} satisfies Prisma.ExecutionInclude;

type ExecutionWithRelations = Prisma.ExecutionGetPayload<{ include: typeof EXECUTION_INCLUDE }>;

const ACTIVE_STATUSES: ExecutionStatus[] = ['Pending', 'Running'];

/** Admins and Developers see every execution; other roles only the runs they started. */
export function visibleTo(user: AuthUser): Prisma.ExecutionWhereInput {
  return user.role === 'Admin' || user.role === 'Developer' ? {} : { triggeredById: user.id };
}

function parseJsonRecord(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toDto(execution: ExecutionWithRelations): ExecutionDto {
  return {
    id: execution.id.toString(),
    taskId: execution.taskId,
    taskName: execution.task.name,
    versionNumber: execution.taskVersion.versionNumber,
    agentId: execution.agentId,
    agentName: execution.agent.name,
    status: execution.status as ExecutionStatus,
    inputs: parseJsonRecord(execution.inputValuesJson) ?? {},
    outputs: parseJsonRecord(execution.outputValuesJson),
    errorMessage: execution.errorMessage,
    triggeredBy: execution.triggeredBy?.username ?? null,
    scheduleId: execution.scheduleId,
    scheduleName: execution.schedule?.name ?? null,
    createdAt: execution.createdAt.toISOString(),
    startedAt: execution.startedAt?.toISOString() ?? null,
    completedAt: execution.completedAt?.toISOString() ?? null,
    durationMs: execution.durationMs,
  };
}

/** Names of tasks called through `runtask --name:"..."` (dynamic `$names` are resolved by the agent at run time). */
function calledTaskNames(commands: readonly Command[], into = new Set<string>()): Set<string> {
  for (const command of commands) {
    const name = command.params.name;
    if (command.type === 'runtask' && name && !name.includes('$')) into.add(name);
    if (command.body) calledTaskNames(command.body, into);
    for (const clause of command.branches ?? []) calledTaskNames(clause.body, into);
  }
  return into;
}

/**
 * Starts executions on agents and records what agents report back. Status transitions only move
 * forward (Pending → Running → finished), so late or duplicate agent messages are ignored.
 */
export class ExecutionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private readonly finishListeners: ((execution: ExecutionDto) => void)[] = [];

  /** Called after every execution reaches a final status (notifications, metrics). */
  onFinished(listener: (execution: ExecutionDto) => void): void {
    this.finishListeners.push(listener);
  }

  async start(taskId: number, agentId: number | undefined, inputs: Record<string, unknown>, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    return this.launch({ taskId, agentId, agentGroupId: null, inputs, triggeredById: actor.id, scheduleId: null, ipAddress });
  }

  /**
   * A run started by a schedule, on behalf of the user who created the schedule (their access
   * applies, e.g. to vaults).
   */
  async startForSchedule(schedule: { id: number; taskId: number; agentId: number | null; agentGroupId: number | null; inputs: Record<string, unknown>; createdById: number }): Promise<ExecutionDto> {
    return this.launch({
      taskId: schedule.taskId,
      agentId: schedule.agentId ?? undefined,
      agentGroupId: schedule.agentGroupId,
      inputs: schedule.inputs,
      triggeredById: schedule.createdById,
      scheduleId: schedule.id,
      ipAddress: null,
    });
  }

  /** True while an execution started by this schedule is pending or running. */
  async hasActiveRun(scheduleId: number): Promise<boolean> {
    return (await this.prisma.execution.count({ where: { scheduleId, status: { in: ACTIVE_STATUSES } } })) > 0;
  }

  private async launch(request: {
    taskId: number;
    agentId: number | undefined;
    agentGroupId: number | null;
    inputs: Record<string, unknown>;
    triggeredById: number;
    scheduleId: number | null;
    ipAddress: string | null;
  }): Promise<ExecutionDto> {
    const { taskId, agentId, inputs } = request;
    const task = await this.prisma.task.findFirst({ where: { id: taskId, isActive: true }, include: { currentVersion: true } });
    if (!task) throw AppError.notFound('Task not found');
    if (!task.currentVersion) throw AppError.badRequest('Save the task before running it');

    // Disabled commands are left out and steps flattened into their commands (older agents know neither).
    const commands = withoutSteps(withoutDisabled(withCanonicalLineNumbers(parseStoredCommands(task.currentVersion.commandsJson))));
    const tasks = await this.collectCalledTasks(task.name, commands);
    const agent = await this.pickAgent(agentId, request.agentGroupId);

    const execution = await this.prisma.execution.create({
      data: {
        taskId: task.id,
        taskVersionId: task.currentVersion.id,
        agentId: agent,
        status: 'Pending',
        inputValuesJson: JSON.stringify(inputs),
        triggeredById: request.triggeredById,
        scheduleId: request.scheduleId,
      },
      include: EXECUTION_INCLUDE,
    });
    const executionId = execution.id.toString();
    this.hub.notifyExecutionsChanged();
    await this.audit.record({
      userId: request.triggeredById,
      action: AUDIT_ACTIONS.executionStart,
      entityType: 'Execution',
      entityId: executionId,
      details: { taskId: task.id, taskName: task.name, agentId: agent, ...(request.scheduleId ? { scheduleId: request.scheduleId } : {}) },
      ipAddress: request.ipAddress,
    });

    const payload: ExecuteTaskPayload = { executionId, taskName: task.name, commands, inputs, tasks };
    const accepted = await this.hub.sendToAgent(agent, AGENT_EVENTS.execute, payload);
    if (!accepted) {
      await this.finish(executionId, 'Failed', null, 'The agent did not accept the task (offline, busy or not responding)');
    }
    return this.get(executionId);
  }

  async get(id: string): Promise<ExecutionDto> {
    const execution = await this.prisma.execution.findUnique({ where: { id: BigInt(id) }, include: EXECUTION_INCLUDE });
    if (!execution) throw AppError.notFound('Execution not found');
    return toDto(execution);
  }

  /** Newest first, filtered; Runners and Users only see the runs they started. */
  async list(query: ListExecutionsInput, user: AuthUser): Promise<PaginatedExecutions> {
    const where: Prisma.ExecutionWhereInput = {
      ...visibleTo(user),
      ...(query.taskId ? { taskId: query.taskId } : {}),
      ...(query.agentId ? { agentId: query.agentId } : {}),
      ...(query.scheduleId ? { scheduleId: query.scheduleId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { task: { name: { contains: query.search } } } : {}),
    };
    const [total, executions] = await Promise.all([
      this.prisma.execution.count({ where }),
      this.prisma.execution.findMany({
        where,
        include: EXECUTION_INCLUDE,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items: executions.map(toDto), total, page: query.page, pageSize: query.pageSize };
  }

  /** Like get, but executions the user may not see do not exist for them. */
  async getVisible(id: string, user: AuthUser): Promise<ExecutionDto> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(id), ...visibleTo(user) }, include: EXECUTION_INCLUDE });
    if (!execution) throw AppError.notFound('Execution not found');
    return toDto(execution);
  }

  async logs(id: string, user: AuthUser): Promise<ExecutionLogDto[]> {
    await this.getVisible(id, user);
    const logs = await this.prisma.executionLog.findMany({ where: { executionId: BigInt(id) }, orderBy: { id: 'asc' } });
    return logs.map((log) => ({
      id: log.id.toString(),
      timestamp: log.timestamp.toISOString(),
      level: log.logLevel as ExecutionLogDto['level'],
      message: log.message,
      lineNumber: log.lineNumber,
      commandType: log.commandType,
    }));
  }

  async cancel(id: string, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    const execution = await this.getVisible(id, actor);
    if (!ACTIVE_STATUSES.includes(execution.status)) throw AppError.conflict(`The execution is already ${execution.status.toLowerCase()}`);
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.executionCancel, entityType: 'Execution', entityId: id, ipAddress });
    const delivered = await this.hub.sendToAgent(execution.agentId, AGENT_EVENTS.cancel, { executionId: id });
    // Without the agent nothing is running any more; with it, the agent reports Cancelled itself.
    if (!delivered) await this.finish(id, 'Cancelled', null, 'Cancelled while the agent was unreachable');
    return this.get(id);
  }

  // ─── Agent reports ──────────────────────────────────────────────────

  async markRunning(agentId: number, executionId: string): Promise<void> {
    const updated = await this.prisma.execution.updateMany({
      where: { id: BigInt(executionId), agentId, status: 'Pending' },
      data: { status: 'Running', startedAt: new Date() },
    });
    if (updated.count > 0) {
      this.hub.notifyExecution(executionId, MONITOR_EVENTS.status, await this.get(executionId));
      this.hub.notifyExecutionsChanged();
    }
  }

  async appendLogs(agentId: number, payload: AgentLogPayload): Promise<void> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId }, select: { id: true } });
    if (!execution) return;
    const entries = (await this.settings.get('executions.storeDebugLogs')) ? payload.entries : payload.entries.filter((entry) => entry.level !== 'Debug');
    if (entries.length === 0) return;
    await this.prisma.executionLog.createMany({
      data: entries.map((entry) => ({
        executionId: execution.id,
        timestamp: new Date(entry.timestamp),
        logLevel: entry.level,
        message: entry.message,
        lineNumber: entry.line ?? null,
        commandType: entry.commandType ?? null,
      })),
    });
    this.hub.notifyExecution(payload.executionId, MONITOR_EVENTS.log, { executionId: payload.executionId, entries });
  }

  async complete(agentId: number, payload: AgentCompletePayload): Promise<void> {
    const owned = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId }, select: { id: true } });
    if (!owned) return;
    const error = payload.error
      ? `${payload.error.line ? `Line ${payload.error.line}: ` : ''}${payload.error.message}`
      : null;
    await this.finish(payload.executionId, payload.status, payload.outputs ?? null, error);
  }

  /** Executions an agent was running when it disconnected can never finish. */
  async failActiveOnAgent(agentId: number, reason: string): Promise<void> {
    const active = await this.prisma.execution.findMany({ where: { agentId, status: { in: ACTIVE_STATUSES } }, select: { id: true } });
    for (const { id } of active) await this.finish(id.toString(), 'Failed', null, reason);
  }

  /** On server start: whatever was in flight lost its connection. */
  async failAllActive(reason: string): Promise<void> {
    await this.prisma.execution.updateMany({
      where: { status: { in: ACTIVE_STATUSES } },
      data: { status: 'Failed', errorMessage: reason, completedAt: new Date() },
    });
  }

  private async finish(executionId: string, status: ExecutionStatus, outputs: Record<string, unknown> | null, errorMessage: string | null): Promise<void> {
    const execution = await this.prisma.execution.findUnique({ where: { id: BigInt(executionId) }, select: { startedAt: true, createdAt: true } });
    if (!execution) return;
    const completedAt = new Date();
    const updated = await this.prisma.execution.updateMany({
      where: { id: BigInt(executionId), status: { in: ACTIVE_STATUSES } },
      data: {
        status,
        completedAt,
        durationMs: completedAt.getTime() - (execution.startedAt ?? execution.createdAt).getTime(),
        outputValuesJson: outputs ? JSON.stringify(outputs) : null,
        errorMessage,
      },
    });
    if (updated.count > 0) {
      const finished = await this.get(executionId);
      this.hub.notifyExecution(executionId, MONITOR_EVENTS.status, finished);
      this.hub.notifyExecutionsChanged();
      for (const listener of this.finishListeners) listener(finished);
    }
  }

  /**
   * The requested agent, or the first connected, approved agent without an active execution
   * (of the group, when one is given).
   */
  private async pickAgent(agentId: number | undefined, agentGroupId: number | null): Promise<number> {
    const busy = new Set(
      (await this.prisma.execution.findMany({ where: { status: { in: ACTIVE_STATUSES } }, select: { agentId: true } })).map((e) => e.agentId),
    );
    if (agentId !== undefined) {
      const agent = await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } });
      if (!agent) throw AppError.notFound('Agent not found');
      if (agent.approvalStatus !== 'Approved') throw AppError.conflict(`Agent '${agent.name}' is not approved`);
      if (!this.hub.isAgentConnected(agentId)) throw AppError.conflict(`Agent '${agent.name}' is offline`);
      if (busy.has(agentId)) throw AppError.conflict(`Agent '${agent.name}' is already running a task`);
      return agentId;
    }
    const connected = this.hub.connectedAgentIds();
    const candidates = await this.prisma.agent.findMany({
      where: { id: { in: connected }, isActive: true, approvalStatus: 'Approved', ...(agentGroupId !== null ? { groupMembers: { some: { agentGroupId } } } : {}) },
      orderBy: { name: 'asc' },
      select: { id: true },
    });
    const free = candidates.find((agent) => !busy.has(agent.id));
    if (free) return free.id;
    if (agentGroupId !== null) throw AppError.conflict(candidates.length === 0 ? 'No agent of the group is online' : 'All online agents of the group are busy');
    if (connected.length === 0) throw AppError.conflict('No agent is online');
    throw AppError.conflict(candidates.length === 0 ? 'No approved agent is online' : 'All online agents are busy');
  }

  /** Current versions of every task reachable through runtask, so the agent can run them offline. */
  private async collectCalledTasks(rootName: string, commands: readonly Command[]): Promise<ExecuteTaskPayload['tasks']> {
    const found = new Map<string, Command[]>();
    const pending = [...calledTaskNames(commands)];
    const seen = new Set([rootName.toLowerCase()]);
    while (pending.length > 0) {
      const name = pending.pop()!;
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const called = await this.prisma.task.findFirst({ where: { name, isActive: true }, include: { currentVersion: true } });
      if (!called?.currentVersion) throw AppError.badRequest(`runtask calls '${name}', which does not exist or has never been saved`);
      const calledCommands = withoutSteps(withoutDisabled(withCanonicalLineNumbers(parseStoredCommands(called.currentVersion.commandsJson))));
      found.set(called.name, calledCommands);
      pending.push(...calledTaskNames(calledCommands));
    }
    return [...found].map(([name, taskCommands]) => ({ name, commands: taskCommands }));
  }
}
