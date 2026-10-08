import type { FastifyBaseLogger } from 'fastify';
import {
  findNode,
  splitEmails,
  summarizeCommand,
  withCanonicalLineNumbers,
  type AgentElementHealthPayload,
  type Command,
  type ElementOutcome,
  type HealingKind,
  type SelectorHealthItem,
  type SelectorHealthReport,
  type SelectorHealthSummary,
  type SelectorStatus,
} from '@task1/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { MailService } from './mail-service.js';
import type { SettingsService } from './settings-service.js';
import { parseStoredCommands } from './task-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How often the daily report checks whether its hour has come. */
const REPORT_CHECK_MS = 10 * 60 * 1000;
const STATUS_ORDER: readonly SelectorStatus[] = ['Broken', 'Healed', 'Fallback', 'Drifting', 'Healthy'];

interface CheckRow {
  executionId: bigint;
  commandId: string;
  line: number | null;
  kind: string;
  outcome: string;
  score: number | null;
  createdAt: Date;
  execution: { taskId: number; status: string };
}

/** The checks of one command in the period, newest first. */
interface CommandChecks {
  latest: CheckRow;
  rows: CheckRow[];
}

/**
 * Selector health: how every element command found its element in recent runs (own locator,
 * fallback, self-healing, not at all) and how much the element still looked like the captured
 * one. Shows selectors that drift before they break, without extra runs: the measurements come
 * from the normal runs (`task:elements`). A daily email lists the ones that need attention.
 */
export class SelectorHealthService {
  private timer: NodeJS.Timeout | null = null;
  private lastReportDay: string | null = null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    private readonly log: FastifyBaseLogger,
  ) {}

  /** From the agent running the execution; others' reports are ignored. */
  async record(agentId: number, payload: AgentElementHealthPayload): Promise<void> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId }, select: { id: true } });
    if (!execution || payload.entries.length === 0) return;
    await this.prisma.elementCheck.createMany({
      data: payload.entries.map((entry) => ({
        executionId: execution.id,
        commandId: entry.commandId,
        line: entry.line ?? null,
        kind: entry.kind,
        outcome: entry.outcome,
        score: entry.score,
        uses: entry.uses,
      })),
    });
  }

  async summary(days: number): Promise<SelectorHealthSummary> {
    const { checks, drift } = await this.load(days);
    return this.summarize(days, checks, drift);
  }

  async report(days: number): Promise<SelectorHealthReport> {
    const { checks, drift } = await this.load(days);
    const locate = await this.commandLocator([...new Set([...checks.values()].map(({ latest }) => latest.execution.taskId))]);
    const items = await Promise.all(
      [...checks.values()].map(async ({ latest, rows }): Promise<SelectorHealthItem> => {
        const owner = await locate(latest.commandId, latest.execution.taskId);
        const scores = rows.map((row) => row.score).filter((score): score is number => score !== null);
        return {
          commandId: latest.commandId,
          taskId: owner?.taskId ?? null,
          taskName: owner?.taskName ?? null,
          line: owner?.command.line ?? latest.line,
          commandType: owner?.command.type ?? null,
          summary: owner ? summarizeCommand(owner.command) : null,
          kind: latest.kind as HealingKind,
          status: statusOf(latest, drift),
          lastScore: latest.score,
          minScore: scores.length > 0 ? Math.min(...scores) : null,
          runs: new Set(rows.map((row) => row.executionId)).size,
          lastAt: latest.createdAt.toISOString(),
          lastExecutionId: latest.executionId.toString(),
        };
      }),
    );
    items.sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        (a.minScore ?? 1) - (b.minScore ?? 1) ||
        (a.taskName ?? '').localeCompare(b.taskName ?? '') ||
        (a.line ?? 0) - (b.line ?? 0),
    );
    return { summary: this.summarize(days, checks, drift), items };
  }

  /** Checks every few minutes whether the daily report is due (Settings → Notifications). */
  start(): void {
    const tick = () => void this.sendDailyReportIfDue().catch((error: unknown) => this.log.warn({ err: error }, 'Could not send the selector health report'));
    this.timer = setInterval(tick, REPORT_CHECK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Sends the report once a day, in the configured hour, when there are recipients and selectors that need attention. */
  async sendDailyReportIfDue(now = new Date()): Promise<boolean> {
    const settings = await this.settings.getMany(['notifications.selectorHealthEmails', 'notifications.selectorHealthHour']);
    const recipients = splitEmails(settings['notifications.selectorHealthEmails']);
    const day = now.toDateString();
    if (recipients.length === 0 || now.getHours() !== settings['notifications.selectorHealthHour'] || this.lastReportDay === day) return false;
    this.lastReportDay = day;
    const report = await this.report(1);
    const attention = report.items.filter((item) => item.status !== 'Healthy');
    if (attention.length === 0) return false;
    await this.mail.send({ to: recipients, subject: `Selector health: ${headline(report.summary)}`, text: reportText(report.summary, attention) });
    return true;
  }

  private async load(days: number): Promise<{ checks: Map<string, CommandChecks>; drift: number }> {
    const since = new Date(Date.now() - days * DAY_MS);
    const [rows, settings] = await Promise.all([
      this.prisma.elementCheck.findMany({
        where: { createdAt: { gte: since } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { executionId: true, commandId: true, line: true, kind: true, outcome: true, score: true, createdAt: true, execution: { select: { taskId: true, status: true } } },
      }),
      this.settings.getMany(['healing.driftWarning']),
    ]);
    const checks = new Map<string, CommandChecks>();
    for (const row of rows) {
      const seen = checks.get(row.commandId);
      if (seen) seen.rows.push(row);
      else checks.set(row.commandId, { latest: row, rows: [row] });
    }
    return { checks, drift: settings['healing.driftWarning'] / 100 };
  }

  private summarize(days: number, checks: Map<string, CommandChecks>, drift: number): SelectorHealthSummary {
    const statuses: SelectorHealthSummary['statuses'] = { Broken: 0, Healed: 0, Fallback: 0, Drifting: 0, Healthy: 0 };
    let healedSteps = 0;
    let fallbackSteps = 0;
    const prevented = new Set<bigint>();
    for (const { latest, rows } of checks.values()) {
      statuses[statusOf(latest, drift)]++;
      for (const row of rows) {
        if (row.outcome === 'Healed') healedSteps++;
        if (row.outcome === 'Fallback') fallbackSteps++;
        if ((row.outcome === 'Healed' || row.outcome === 'Fallback') && row.execution.status === 'Completed') prevented.add(row.executionId);
      }
    }
    return { days, checked: checks.size, statuses, healedSteps, fallbackSteps, preventedFailures: prevented.size };
  }

  /**
   * Finds a command by id in the current version of the task that ran it, else (a task called
   * through runtask) in any other task; the other tasks are loaded only when needed.
   */
  private async commandLocator(taskIds: number[]) {
    type Owner = { taskId: number; taskName: string; command: Command };
    const load = async (where: object) => {
      const tasks = await this.prisma.task.findMany({ where: { isActive: true, currentVersionId: { not: null }, ...where }, select: { id: true, name: true, currentVersion: true } });
      return tasks.map((task) => ({ id: task.id, name: task.name, commands: withCanonicalLineNumbers(parseStoredCommands(task.currentVersion!)) }));
    };
    const roots = new Map((await load({ id: { in: taskIds } })).map((task) => [task.id, task]));
    let all: Awaited<ReturnType<typeof load>> | null = null;
    const find = (task: { id: number; name: string; commands: Command[] }, commandId: string): Owner | null => {
      const found = findNode(task.commands, commandId);
      return found && !found.isClause ? { taskId: task.id, taskName: task.name, command: found.node as Command } : null;
    };
    return async (commandId: string, taskId: number): Promise<Owner | null> => {
      const root = roots.get(taskId);
      const own = root ? find(root, commandId) : null;
      if (own) return own;
      all ??= await load({});
      for (const task of all) {
        const owner = find(task, commandId);
        if (owner) return owner;
      }
      return null;
    };
  }
}

function statusOf(check: { outcome: string; score: number | null }, drift: number): SelectorStatus {
  switch (check.outcome as ElementOutcome) {
    case 'Failed':
      return 'Broken';
    case 'Healed':
      return 'Healed';
    case 'Fallback':
      return 'Fallback';
    default:
      return check.score !== null && check.score < drift ? 'Drifting' : 'Healthy';
  }
}

function headline(summary: SelectorHealthSummary): string {
  const parts = (['Broken', 'Healed', 'Fallback', 'Drifting'] as const).filter((status) => summary.statuses[status] > 0).map((status) => `${summary.statuses[status]} ${status.toLowerCase()}`);
  return parts.join(', ');
}

const percent = (score: number | null) => (score === null ? '–' : `${Math.floor(score * 100)} %`);

function reportText(summary: SelectorHealthSummary, items: readonly SelectorHealthItem[]): string {
  return [
    `Selector health of the last 24 hours: ${summary.checked} element commands ran, ${headline(summary)}.`,
    summary.preventedFailures > 0 ? `${summary.preventedFailures} runs completed only because an element was healed or found by a fallback.` : null,
    '',
    ...items.map(
      (item) =>
        `[${item.status}] ${item.taskName ?? 'Unknown task'}${item.line !== null ? `, line ${item.line}` : ''}: ${item.summary ?? item.commandId} (similarity ${percent(item.lastScore)}, lowest ${percent(item.minScore)}, run ${item.lastExecutionId})`,
    ),
    '',
    'Broken: not found. Healed: a similar element was used (apply the suggestion in the editor). Fallback: found by a fallback locator (re-capture it). Drifting: found, but the element changed since it was captured.',
    'Botream → Selector health shows the details.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}
