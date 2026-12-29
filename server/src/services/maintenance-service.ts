import type { FastifyBaseLogger } from 'fastify';
import { splitEmails, type ExecutionDto, type RetentionResult } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { MailService } from './mail-service.js';
import type { SettingsService } from './settings-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Deleted per statement, so a large backlog never becomes one huge transaction. */
const BATCH_SIZE = 500;
const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 60 * 1000;

/**
 * Housekeeping driven by the system settings: deletes old executions (with their logs) and old
 * audit entries, and emails the configured recipients when a scheduled run fails.
 */
export class MaintenanceService {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** Runs the retention cleanup shortly after start and then every few hours. */
  start(): void {
    const run = () => void this.applyRetention().catch((error: unknown) => this.log.error({ err: error }, 'Retention cleanup failed'));
    const first = setTimeout(() => {
      run();
      this.timer = setInterval(run, RETENTION_INTERVAL_MS);
      this.timer.unref();
    }, FIRST_RUN_DELAY_MS);
    first.unref();
    this.timer = first;
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async runRetentionNow(actor: AuthUser, ipAddress: string): Promise<RetentionResult> {
    const result = await this.applyRetention();
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.retentionRun, entityType: 'SystemSetting', details: { ...result }, ipAddress });
    return result;
  }

  async applyRetention(): Promise<RetentionResult> {
    const retention = await this.settings.getMany(['executions.retentionDays', 'audit.retentionDays']);
    const result: RetentionResult = { executionsDeleted: 0, logsDeleted: 0, auditEntriesDeleted: 0 };

    const executionDays = retention['executions.retentionDays'];
    if (executionDays > 0) {
      const cutoff = new Date(Date.now() - executionDays * DAY_MS);
      for (;;) {
        const batch = await this.prisma.execution.findMany({
          where: { createdAt: { lt: cutoff }, status: { notIn: ['Pending', 'Running'] } },
          select: { id: true },
          take: BATCH_SIZE,
        });
        if (batch.length === 0) break;
        const ids = batch.map((execution) => execution.id);
        result.logsDeleted += (await this.prisma.executionLog.deleteMany({ where: { executionId: { in: ids } } })).count;
        result.executionsDeleted += (await this.prisma.execution.deleteMany({ where: { id: { in: ids } } })).count;
      }
    }

    const auditDays = retention['audit.retentionDays'];
    if (auditDays > 0) {
      const cutoff = new Date(Date.now() - auditDays * DAY_MS);
      result.auditEntriesDeleted = (await this.prisma.auditLog.deleteMany({ where: { timestamp: { lt: cutoff } } })).count;
    }

    if (result.executionsDeleted + result.auditEntriesDeleted > 0) this.log.info(result, 'Retention cleanup deleted old records');
    return result;
  }

  /**
   * Called for every finished execution: failed runs started by a schedule or a trigger (and by
   * hand, when that is on) are emailed; errors are only logged.
   */
  async onExecutionFinished(execution: ExecutionDto): Promise<void> {
    if (execution.status !== 'Failed') return;
    const settings = await this.settings.getMany(['notifications.scheduleFailureEmails', 'notifications.manualRunFailures']);
    const unattended = execution.scheduleId !== null || execution.triggerId !== null;
    if (!unattended && !settings['notifications.manualRunFailures']) return;
    const recipients = splitEmails(settings['notifications.scheduleFailureEmails']);
    if (recipients.length === 0) return;
    const kind = execution.scheduleId !== null ? 'Scheduled run' : execution.triggerId !== null ? 'Triggered run' : 'Run';
    try {
      await this.mail.send({
        to: recipients,
        subject: `${kind} failed: ${execution.taskName}`,
        text: [
          `The ${kind.toLowerCase()} of "${execution.taskName}" failed.`,
          '',
          ...(execution.scheduleId !== null ? [`Schedule:  ${execution.scheduleName ?? execution.scheduleId}`] : []),
          ...(execution.triggerId !== null ? [`Trigger:   ${execution.triggerName ?? execution.triggerId}`] : []),
          ...(!unattended ? [`Started by: ${execution.triggeredBy ?? '-'}`] : []),
          `Agent:     ${execution.agentName}`,
          `Started:   ${execution.startedAt ?? execution.createdAt}`,
          `Execution: #${execution.id}`,
          '',
          `Error: ${execution.errorMessage ?? 'unknown'}`,
        ].join('\n'),
      });
    } catch (error) {
      this.log.warn({ err: error, executionId: execution.id }, 'Could not email the failed scheduled run');
    }
  }
}
