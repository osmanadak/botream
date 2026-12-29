import type { FastifyBaseLogger } from 'fastify';
import { splitEmails, type ExecutionDto } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { ExecutionService } from './execution-service.js';
import type { MailService } from './mail-service.js';
import type { QueueService } from './queue-service.js';
import type { SettingsService } from './settings-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const WATCH_INTERVAL_MS = 30 * 1000;
/** The usual duration of a task: the average of its completed runs in this many days… */
const AVERAGE_DAYS = 30;
/** …when there are at least this many. */
const MIN_RUNS = 3;
/** Short tasks are not worth an email however much longer they take. */
const MIN_ELAPSED_MS = 2 * 60 * 1000;

const minutes = (ms: number) => {
  const value = Math.round(ms / 6000) / 10;
  return `${value} minute${value === 1 ? '' : 's'}`;
};

/**
 * Watches running executions and queue deadlines: stops the runs past their task's maximum run
 * time (they fail, so the failure email follows), emails once when a run takes far longer than
 * its task usually does, and emails the work items that went past their deadline (Settings →
 * Notifications), before anyone notices a robot that hangs overnight or a queue falling behind.
 */
export class RunWatchService {
  private timer: NodeJS.Timeout | null = null;
  /** Runs already reported as taking too long (forgotten when they finish). */
  private readonly warned = new Set<string>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly executions: ExecutionService,
    private readonly queues: QueueService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly log: FastifyBaseLogger,
  ) {}

  start(intervalMs = WATCH_INTERVAL_MS): void {
    const tick = () => void this.check().catch((error: unknown) => this.log.warn({ err: error }, 'Watching the running executions failed'));
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  onExecutionFinished(execution: ExecutionDto): void {
    this.warned.delete(execution.id);
  }

  async check(now = new Date()): Promise<{ stopped: string[]; warned: string[]; overdueItems: string[] }> {
    const stopped = await this.executions.stopOverdue(now);
    const warned = await this.warnLongRuns(now, new Set(stopped));
    const overdueItems = await this.warnOverdueItems(now);
    return { stopped, warned, overdueItems };
  }

  /** One email per check listing the work items that went past their deadline since the last one. */
  private async warnOverdueItems(now: Date): Promise<string[]> {
    const recipients = splitEmails(await this.settings.get('notifications.queueOverdueEmails'));
    if (recipients.length === 0) return [];
    const items = await this.queues.takeNewlyOverdue(now);
    if (items.length === 0) return [];
    const queues = [...new Set(items.map((item) => item.queue))];
    try {
      await this.mail.send({
        to: recipients,
        subject: `${items.length} work item${items.length === 1 ? '' : 's'} past the deadline: ${queues.join(', ')}`,
        text: [
          `These work items are not done and went past their deadline:`,
          '',
          ...items.map((item) => `[${item.queue}] ${item.reference ?? `#${item.id}`} (${item.status === 'New' ? 'waiting' : 'in progress'}), due ${item.dueAt.toISOString()}`),
          '',
          'Each item is reported once. Botream → Queues shows the queue; a queue falling behind may need another robot or a higher priority for these items.',
        ].join('\n'),
      });
    } catch (error) {
      this.log.warn({ err: error }, 'Could not email the overdue work items');
    }
    return items.map((item) => item.id);
  }

  /** Runs going longer than `notifications.longRunFactor` × their task's average; runs from the editor are left out. */
  private async warnLongRuns(now: Date, stopped: ReadonlySet<string>): Promise<string[]> {
    const settings = await this.settings.getMany(['notifications.longRunFactor', 'notifications.scheduleFailureEmails']);
    const factor = settings['notifications.longRunFactor'];
    const recipients = splitEmails(settings['notifications.scheduleFailureEmails']);
    if (factor <= 0 || recipients.length === 0) return [];

    const running = (
      await this.prisma.execution.findMany({
        where: { status: 'Running', isLocal: false, startedAt: { not: null } },
        select: {
          id: true,
          taskId: true,
          startedAt: true,
          task: { select: { name: true } },
          agent: { select: { name: true } },
          schedule: { select: { name: true } },
          trigger: { select: { name: true } },
          triggeredBy: { select: { username: true } },
        },
      })
    ).filter((run) => !this.warned.has(run.id.toString()) && !stopped.has(run.id.toString()) && now.getTime() - run.startedAt!.getTime() >= MIN_ELAPSED_MS);
    if (running.length === 0) return [];

    const averages = await this.prisma.execution.groupBy({
      by: ['taskId'],
      where: { taskId: { in: [...new Set(running.map((run) => run.taskId))] }, status: 'Completed', durationMs: { not: null }, completedAt: { gte: new Date(now.getTime() - AVERAGE_DAYS * DAY_MS) } },
      _avg: { durationMs: true },
      _count: { _all: true },
    });
    const usual = new Map(averages.filter((row) => row._count._all >= MIN_RUNS && row._avg.durationMs).map((row) => [row.taskId, row._avg.durationMs!]));

    const warned: string[] = [];
    for (const run of running) {
      const average = usual.get(run.taskId);
      const elapsed = now.getTime() - run.startedAt!.getTime();
      if (average === undefined || elapsed < factor * average) continue;
      const id = run.id.toString();
      this.warned.add(id);
      warned.push(id);
      const origin = run.schedule ? `Schedule:  ${run.schedule.name}` : run.trigger ? `Trigger:   ${run.trigger.name}` : `Started by: ${run.triggeredBy?.username ?? '-'}`;
      try {
        await this.mail.send({
          to: recipients,
          subject: `Run taking longer than usual: ${run.task.name}`,
          text: [
            `The run of "${run.task.name}" has been going for ${minutes(elapsed)}; its completed runs of the last ${AVERAGE_DAYS} days took ${minutes(average)} on average.`,
            'It may be stuck (a dialog waiting for an answer, a page that never loads). It keeps running: stop it in Botream → Executions if it is.',
            '',
            origin,
            `Agent:     ${run.agent.name}`,
            `Started:   ${run.startedAt!.toISOString()}`,
            `Execution: #${id}`,
          ].join('\n'),
        });
      } catch (error) {
        this.log.warn({ err: error, executionId: id }, 'Could not email the long-running execution');
      }
    }
    return warned;
  }
}
