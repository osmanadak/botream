import {
  nextRunTimes,
  SCHEDULE_RUN_STATUSES,
  WAKE_NEEDS_TARGET_MESSAGE,
  type CreateScheduleRequest,
  type ScheduleDto,
  type createScheduleRequestSchema,
  type updateScheduleRequestSchema,
} from '@botream/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient, Schedule } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import { assertRobotTarget } from './agent-targets.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { ExecutionService } from './execution-service.js';
import type { Scheduler, TriggerReason } from './scheduler.js';
import type { WakeService } from './wake-service.js';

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
/** A run waiting for an agent tries again this often (and at once when an agent becomes free). */
const WAITING_RETRY_MS = 15_000;
/** Wake-on-LAN packets are sent again this often while a run waits (one may get lost). */
const REWAKE_MS = 5 * 60 * 1000;

const NOT_WAITING = { waitingSince: null, retryAt: null, lastWakeAt: null } as const;

export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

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
    waitForAgentMinutes: schedule.waitForAgentMinutes,
    wakeAgents: schedule.wakeAgents,
    waitingSince: schedule.waitingSince?.toISOString() ?? null,
    nextRunAt: schedule.isActive ? (schedule.nextRunAt?.toISOString() ?? null) : null,
    lastRunAt: schedule.lastRunAt?.toISOString() ?? null,
    lastStatus: (SCHEDULE_RUN_STATUSES as readonly string[]).includes(schedule.lastStatus ?? '') ? (schedule.lastStatus as ScheduleDto['lastStatus']) : null,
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
    private readonly wakeService: Pick<WakeService, 'wake'> | null = null,
  ) {}

  /**
   * An agent may take a run (it connected, finished a run or was approved): runs waiting for an
   * agent try again now instead of at their next retry.
   */
  async agentAvailable(): Promise<void> {
    const waiting = await this.prisma.schedule.updateMany({ where: { isActive: true, retryAt: { not: null } }, data: { retryAt: new Date() } });
    if (waiting.count > 0) this.scheduler.wake();
  }

  get schedulerAvailable(): boolean {
    return this.scheduler.available;
  }

  /** The IANA time zone cron expressions are read in (the server's). */
  get scheduleTimeZone(): string {
    return this.timeZone;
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
    if (data.wakeAgents && data.agentId == null && data.agentGroupId == null) throw AppError.badRequest(WAKE_NEEDS_TARGET_MESSAGE);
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
        waitForAgentMinutes: data.waitForAgentMinutes ?? 0,
        wakeAgents: data.wakeAgents ?? false,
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
    const targetChanged = taskId !== existing.taskId || agentId !== existing.agentId || agentGroupId !== existing.agentGroupId;
    if (targetChanged) await this.assertTarget(taskId, agentId, agentGroupId);
    if ((input.wakeAgents ?? existing.wakeAgents) && agentId === null && agentGroupId === null) throw AppError.badRequest(WAKE_NEEDS_TARGET_MESSAGE);
    const cronExpression = input.cronExpression ?? existing.cronExpression;
    // A run waiting for an agent is dropped when the schedule is switched off or runs something else now.
    const dropWaiting = existing.waitingSince !== null && (input.isActive === false || targetChanged || input.waitForAgentMinutes === 0);
    // Runs use their schedule's owner's access (vaults): whoever changes what it runs becomes the owner.
    const inputsChanged = input.inputs !== undefined && JSON.stringify(input.inputs) !== JSON.stringify(parseInputs(existing.inputValuesJson));
    const ownerChanged = (targetChanged || inputsChanged) && existing.createdById !== actor.id;
    const updated = await this.prisma.schedule.updateMany({
      where: { id },
      data: {
        ...(ownerChanged ? { createdById: actor.id } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        taskId,
        agentId,
        agentGroupId,
        cronExpression,
        ...(input.inputs !== undefined ? { inputValuesJson: JSON.stringify(input.inputs) } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.missedExecutionPolicy !== undefined ? { missedExecutionPolicy: input.missedExecutionPolicy } : {}),
        ...(input.waitForAgentMinutes !== undefined ? { waitForAgentMinutes: input.waitForAgentMinutes } : {}),
        ...(input.wakeAgents !== undefined ? { wakeAgents: input.wakeAgents } : {}),
        ...(dropWaiting ? { ...NOT_WAITING, lastStatus: 'Skipped', lastMessage: 'The schedule changed while the run waited for an agent' } : {}),
        nextRunAt: this.nextRun(cronExpression),
      },
    });
    // Deleted meanwhile.
    if (updated.count === 0) throw AppError.notFound('Schedule not found');
    this.scheduler.wake();
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.scheduleUpdate,
      entityType: 'Schedule',
      entityId: id,
      details: { changedFields: Object.keys(input), ...(ownerChanged ? { ownerChanged: { from: existing.createdById, to: actor.id } } : {}) },
      ipAddress,
    });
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

  /**
   * Starts one run of a schedule (when due, by hand, catching up a missed run, or again for a run
   * waiting for an agent). When no agent is free, a schedule with `waitForAgentMinutes` keeps the
   * run waiting (and wakes the target machines if asked); others skip it until their next time.
   */
  async trigger(id: number, reason: TriggerReason): Promise<void> {
    const schedule = await this.prisma.schedule.findUnique({ where: { id }, include: { task: { select: { isActive: true, currentVersionId: true } } } });
    if (!schedule) return;
    if (!schedule.isActive && reason !== 'manual') return;
    // Another check started the waiting run meanwhile (e.g. an agent connected during a retry).
    if (reason === 'retry' && schedule.waitingSince === null) return;

    let status: 'Started' | 'Skipped' | 'Failed';
    let message: string | null = null;
    if (!schedule.task.isActive || !schedule.task.currentVersionId) {
      status = 'Failed';
      message = schedule.task.isActive ? 'The task has never been saved' : 'The task has been deleted';
    } else if (await this.executions.hasActiveRun(id)) {
      if (reason === 'retry') return;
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
        message =
          schedule.waitingSince !== null && reason !== 'manual'
            ? `Run on ${execution.agentName} after waiting ${formatMinutes(Math.max(1, Math.round((Date.now() - schedule.waitingSince.getTime()) / 60_000)))}`
            : `${reason === 'missed' ? 'Missed run caught up' : reason === 'manual' ? 'Run by hand' : 'Run'} on ${execution.agentName}`;
      } catch (error) {
        const noFreeAgent = error instanceof AppError && error.statusCode === 409;
        const problem = error instanceof Error ? error.message : 'The run could not start';
        if (noFreeAgent && reason !== 'manual' && schedule.waitForAgentMinutes > 0) return this.keepWaiting(schedule, reason, problem);
        // No free agent, agent offline, ... : the schedule tries again at its next time.
        status = noFreeAgent ? 'Skipped' : 'Failed';
        message = problem;
      }
    }

    // A run by hand that could not start leaves a waiting run alone; anything else ends the wait.
    const endsWaiting = status === 'Started' || reason !== 'manual';
    // updateMany: the schedule may have been deleted while the run was starting.
    await this.prisma.schedule.updateMany({
      where: { id },
      data: {
        lastRunAt: new Date(),
        lastStatus: status,
        lastMessage: message?.slice(0, 500) ?? null,
        ...(endsWaiting ? NOT_WAITING : {}),
        ...(reason === 'retry' ? {} : { nextRunAt: this.nextRun(schedule.cronExpression) }),
      },
    });
  }

  /** No agent is free: the run waits (it is retried by `processDue`), waking the target machines when asked. */
  private async keepWaiting(schedule: Schedule, reason: TriggerReason, problem: string): Promise<void> {
    const now = new Date();
    // A new run time while an earlier run still waits: they are one run, which waits from its own
    // time again only if the earlier wait is already over.
    const waitingSince =
      schedule.waitingSince !== null && (reason === 'retry' || now.getTime() < schedule.waitingSince.getTime() + schedule.waitForAgentMinutes * 60_000) ? schedule.waitingSince : now;
    let lastWakeAt = waitingSince === now ? null : schedule.lastWakeAt;
    if (schedule.wakeAgents && this.wakeService && (lastWakeAt === null || now.getTime() - lastWakeAt.getTime() >= REWAKE_MS)) {
      const woken = await this.wakeService.wake(await this.targetAgentIds(schedule));
      if (woken.agents.length > 0) lastWakeAt = now;
    }
    const message = `Waiting up to ${formatMinutes(schedule.waitForAgentMinutes)} for an agent: ${problem}${lastWakeAt !== null ? ' (machine woken with Wake-on-LAN)' : ''}`;
    await this.prisma.schedule.updateMany({
      where: { id: schedule.id },
      data: {
        lastRunAt: waitingSince === now ? now : undefined,
        lastStatus: 'Waiting',
        lastMessage: message.slice(0, 500),
        waitingSince,
        retryAt: new Date(now.getTime() + WAITING_RETRY_MS),
        lastWakeAt,
        ...(reason === 'retry' ? {} : { nextRunAt: this.nextRun(schedule.cronExpression) }),
      },
    });
  }

  /** The agents a schedule may run on, for waking: its agent, or the members of its group. */
  private async targetAgentIds(schedule: Schedule): Promise<number[]> {
    if (schedule.agentId !== null) return [schedule.agentId];
    if (schedule.agentGroupId === null) return [];
    const members = await this.prisma.agentGroupMember.findMany({ where: { agentGroupId: schedule.agentGroupId }, select: { agentId: true } });
    return members.map((member) => member.agentId);
  }

  /** Another attempt of a waiting run, or its end when the wait is over. */
  private async retryWaiting(schedule: Schedule, now: Date): Promise<void> {
    if (schedule.waitingSince === null) return;
    const deadline = schedule.waitingSince.getTime() + schedule.waitForAgentMinutes * 60_000;
    if (!schedule.isActive || now.getTime() >= deadline) {
      await this.prisma.schedule.updateMany({
        where: { id: schedule.id, waitingSince: schedule.waitingSince },
        data: { ...NOT_WAITING, lastStatus: 'Skipped', lastMessage: `No agent became free within ${formatMinutes(schedule.waitForAgentMinutes)}` },
      });
      return;
    }
    await this.trigger(schedule.id, 'retry');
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

    // Runs waiting for an agent: claimed the same way, by moving their next attempt forward.
    const triggered = new Set(due.map((schedule) => schedule.id));
    const waiting = await this.prisma.schedule.findMany({ where: { retryAt: { lte: now } } });
    for (const schedule of waiting) {
      if (triggered.has(schedule.id)) continue;
      const claimed = await this.prisma.schedule.updateMany({
        where: { id: schedule.id, retryAt: schedule.retryAt },
        data: { retryAt: new Date(now.getTime() + WAITING_RETRY_MS) },
      });
      if (claimed.count === 1) runs.push(this.retryWaiting(schedule, now));
    }

    // Starting runs waits for agents; schedules due at the same time start side by side. A failure
    // (e.g. the database) goes to the scheduler's log after the others have started.
    const failed = (await Promise.allSettled(runs)).find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
    const [next, retry] = await Promise.all([
      this.prisma.schedule.findFirst({ where: { isActive: true, nextRunAt: { not: null } }, orderBy: { nextRunAt: 'asc' }, select: { nextRunAt: true } }),
      this.prisma.schedule.findFirst({ where: { retryAt: { not: null } }, orderBy: { retryAt: 'asc' }, select: { retryAt: true } }),
    ]);
    const times = [next?.nextRunAt, retry?.retryAt].filter((time): time is Date => time != null);
    return times.length > 0 ? new Date(Math.min(...times.map((time) => time.getTime()))) : null;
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
    await assertRobotTarget(this.prisma, agentId, agentGroupId, 'Schedules');
  }
}
