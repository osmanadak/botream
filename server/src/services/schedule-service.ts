import { nextRunTimes, type CreateScheduleRequest, type ScheduleDto, type createScheduleRequestSchema, type updateScheduleRequestSchema } from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { ExecutionService } from './execution-service.js';
import type { Scheduler, TriggerReason } from './scheduler.js';

type CreateInput = z.output<typeof createScheduleRequestSchema>;
type UpdateInput = z.output<typeof updateScheduleRequestSchema>;

const SCHEDULE_INCLUDE = {
  task: { select: { name: true } },
  agent: { select: { name: true } },
  agentGroup: { select: { name: true } },
  createdBy: { select: { username: true } },
  executions: { select: { id: true }, orderBy: { id: 'desc' }, take: 1 },
} satisfies Prisma.ScheduleInclude;

type ScheduleWithRelations = Prisma.ScheduleGetPayload<{ include: typeof SCHEDULE_INCLUDE }>;

/** Missed runs older than this are not caught up (a restart a day later should not replay). */
const MISSED_RUN_WINDOW_MS = 24 * 60 * 60 * 1000;
/** A due run found later than this was missed rather than just picked up a little late. */
const LATE_TOLERANCE_MS = 2 * 60 * 1000;

function parseInputs(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toDto(schedule: ScheduleWithRelations): ScheduleDto {
  return {
    id: schedule.id,
    name: schedule.name,
    taskId: schedule.taskId,
    taskName: schedule.task.name,
    agentId: schedule.agentId,
    agentName: schedule.agent?.name ?? null,
    agentGroupId: schedule.agentGroupId,
    agentGroupName: schedule.agentGroup?.name ?? null,
    cronExpression: schedule.cronExpression,
    inputs: parseInputs(schedule.inputValuesJson),
    isActive: schedule.isActive,
    missedExecutionPolicy: schedule.missedExecutionPolicy === 'RunOnce' ? 'RunOnce' : 'Skip',
    nextRunAt: schedule.isActive ? (schedule.nextRunAt?.toISOString() ?? null) : null,
    lastRunAt: schedule.lastRunAt?.toISOString() ?? null,
    lastStatus: schedule.lastStatus === 'Started' || schedule.lastStatus === 'Skipped' || schedule.lastStatus === 'Failed' ? schedule.lastStatus : null,
    lastMessage: schedule.lastMessage,
    lastExecutionId: schedule.executions[0]?.id.toString() ?? null,
    createdBy: schedule.createdBy.username,
    createdAt: schedule.createdAt.toISOString(),
  };
}

/**
 * Schedules in SQL Server; `processDue` (called by the Scheduler's timer loop) starts those whose
 * next run time has come. A trigger starts an execution on behalf of the schedule's creator, or
 * records why it could not (no free agent, previous run still going, task gone).
 */
export class ScheduleService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly executions: ExecutionService,
    private readonly scheduler: Scheduler,
    private readonly audit: AuditService,
    private readonly timeZone: string,
  ) {}

  get schedulerAvailable(): boolean {
    return this.scheduler.available;
  }

  async list(): Promise<ScheduleDto[]> {
    const schedules = await this.prisma.schedule.findMany({ include: SCHEDULE_INCLUDE, orderBy: { name: 'asc' } });
    return schedules.map(toDto);
  }

  async get(id: number): Promise<ScheduleDto> {
    return toDto(await this.getOrThrow(id));
  }

  async create(input: CreateInput | CreateScheduleRequest, actor: AuthUser, ipAddress: string): Promise<ScheduleDto> {
    const data = input as CreateInput;
    await this.assertTarget(data.taskId, data.agentId ?? null, data.agentGroupId ?? null);
    const schedule = await this.prisma.schedule.create({
      data: {
        name: data.name,
        taskId: data.taskId,
        agentId: data.agentId ?? null,
        agentGroupId: data.agentGroupId ?? null,
        cronExpression: data.cronExpression,
        inputValuesJson: JSON.stringify(data.inputs ?? {}),
        isActive: data.isActive,
        missedExecutionPolicy: data.missedExecutionPolicy,
        nextRunAt: this.nextRun(data.cronExpression),
        createdById: actor.id,
      },
    });
    this.scheduler.wake();
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.scheduleCreate,
      entityType: 'Schedule',
      entityId: schedule.id,
      details: { name: schedule.name, taskId: schedule.taskId, cron: schedule.cronExpression },
      ipAddress,
    });
    return this.get(schedule.id);
  }

  async update(id: number, input: UpdateInput, actor: AuthUser, ipAddress: string): Promise<ScheduleDto> {
    const existing = await this.getOrThrow(id);
    const taskId = input.taskId ?? existing.taskId;
    const agentId = input.agentId !== undefined ? input.agentId : existing.agentId;
    const agentGroupId = input.agentGroupId !== undefined ? input.agentGroupId : existing.agentGroupId;
    if (input.taskId !== undefined || input.agentId !== undefined || input.agentGroupId !== undefined) await this.assertTarget(taskId, agentId, agentGroupId);
    const cronExpression = input.cronExpression ?? existing.cronExpression;
    await this.prisma.schedule.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        taskId,
        agentId,
        agentGroupId,
        cronExpression,
        ...(input.inputs !== undefined ? { inputValuesJson: JSON.stringify(input.inputs) } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.missedExecutionPolicy !== undefined ? { missedExecutionPolicy: input.missedExecutionPolicy } : {}),
        nextRunAt: this.nextRun(cronExpression),
      },
    });
    this.scheduler.wake();
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.scheduleUpdate, entityType: 'Schedule', entityId: id, details: { changedFields: Object.keys(input) }, ipAddress });
    return this.get(id);
  }

  /** Past executions keep their history; they just lose the link to the schedule. */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const schedule = await this.getOrThrow(id);
    await this.prisma.schedule.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.scheduleDelete, entityType: 'Schedule', entityId: id, details: { name: schedule.name }, ipAddress });
  }

  async runNow(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    await this.getOrThrow(id);
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.scheduleRunNow, entityType: 'Schedule', entityId: id, ipAddress });
    await this.trigger(id, 'manual');
  }

  /** Starts one run of a schedule (when due, by hand, or catching up a missed run). */
  async trigger(id: number, reason: TriggerReason): Promise<void> {
    const schedule = await this.prisma.schedule.findUnique({ where: { id }, include: { task: { select: { isActive: true, currentVersionId: true } } } });
    if (!schedule) return;
    if (!schedule.isActive && reason !== 'manual') return;

    let status: 'Started' | 'Skipped' | 'Failed';
    let message: string | null = null;
    if (!schedule.task.isActive || !schedule.task.currentVersionId) {
      status = 'Failed';
      message = schedule.task.isActive ? 'The task has never been saved' : 'The task has been deleted';
    } else if (await this.executions.hasActiveRun(id)) {
      status = 'Skipped';
      message = 'The previous run is still going';
    } else {
      try {
        const execution = await this.executions.startForSchedule({
          id,
          taskId: schedule.taskId,
          agentId: schedule.agentId,
          agentGroupId: schedule.agentGroupId,
          inputs: parseInputs(schedule.inputValuesJson),
          createdById: schedule.createdById,
        });
        status = 'Started';
        message = `${reason === 'missed' ? 'Missed run caught up' : reason === 'manual' ? 'Run by hand' : 'Run'} on ${execution.agentName}`;
      } catch (error) {
        // No free agent, agent offline, ... : the schedule tries again at its next time.
        status = error instanceof AppError && error.statusCode === 409 ? 'Skipped' : 'Failed';
        message = error instanceof Error ? error.message : 'The run could not start';
      }
    }

    await this.prisma.schedule.update({
      where: { id },
      data: { lastRunAt: new Date(), lastStatus: status, lastMessage: message?.slice(0, 500) ?? null, nextRunAt: this.nextRun(schedule.cronExpression) },
    });
  }

  /**
   * Starts every active schedule whose next run time has come and returns when the next one is
   * due. Each due schedule is claimed by moving its next run time forward only if nobody else
   * did, so a run never starts twice (e.g. two servers on one database). A run that is late by
   * more than a couple of minutes was missed (server stopped or asleep): `RunOnce` schedules
   * catch up once within a day, others wait for their next time.
   */
  async processDue(now = new Date()): Promise<Date | null> {
    const due = await this.prisma.schedule.findMany({ where: { isActive: true, nextRunAt: { lte: now } } });
    const runs: Promise<void>[] = [];
    for (const schedule of due) {
      const dueAt = schedule.nextRunAt!;
      const claimed = await this.prisma.schedule.updateMany({
        where: { id: schedule.id, nextRunAt: dueAt },
        data: { nextRunAt: this.nextRun(schedule.cronExpression, now) },
      });
      if (claimed.count !== 1) continue;
      const lateMs = now.getTime() - dueAt.getTime();
      const reason: TriggerReason | null =
        lateMs <= LATE_TOLERANCE_MS
          ? 'schedule'
          : schedule.missedExecutionPolicy === 'RunOnce' && lateMs < MISSED_RUN_WINDOW_MS
            ? 'missed'
            : null;
      if (reason) runs.push(this.trigger(schedule.id, reason));
    }
    // Starting runs waits for agents; schedules due at the same time start side by side. A failure
    // (e.g. the database) goes to the scheduler's log after the others have started.
    const failed = (await Promise.allSettled(runs)).find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    const next = await this.prisma.schedule.findFirst({
      where: { isActive: true, nextRunAt: { not: null } },
      orderBy: { nextRunAt: 'asc' },
      select: { nextRunAt: true },
    });
    return next?.nextRunAt ?? null;
  }

  private nextRun(cronExpression: string, after = new Date()): Date | null {
    return nextRunTimes(cronExpression, 1, after, this.timeZone)[0] ?? null;
  }

  private async getOrThrow(id: number): Promise<ScheduleWithRelations> {
    const schedule = await this.prisma.schedule.findUnique({ where: { id }, include: SCHEDULE_INCLUDE });
    if (!schedule) throw AppError.notFound('Schedule not found');
    return schedule;
  }

  private async assertTarget(taskId: number, agentId: number | null, agentGroupId: number | null): Promise<void> {
    if (agentId !== null && agentGroupId !== null) throw AppError.badRequest('Choose an agent or an agent group, not both');
    const task = await this.prisma.task.findFirst({ where: { id: taskId, isActive: true } });
    if (!task) throw AppError.notFound('Task not found');
    if (!task.currentVersionId) throw AppError.badRequest('Push the task before scheduling it: schedules run its public version');
    if (agentId !== null && !(await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } }))) {
      throw AppError.notFound('Agent not found');
    }
    if (agentGroupId !== null && !(await this.prisma.agentGroup.findUnique({ where: { id: agentGroupId } }))) {
      throw AppError.notFound('Agent group not found');
    }
  }
}
