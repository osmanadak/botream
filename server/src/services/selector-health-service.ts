import type { FastifyBaseLogger } from 'fastify';
import {
  findNode,
  splitEmails,
  summarizeCommand,
  withCanonicalLineNumbers,
  type AgentElementHealthPayload,
  type Command,
  type CommandSelectorHealth,
  type ElementOutcome,
  type HealingKind,
  type SelectorHealthItem,
  type SelectorHealthReport,
  type SelectorHealthSummary,
  type SelectorStatus,
  type TaskWorkspace,
} from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { MailService } from './mail-service.js';
import type { SettingsService } from './settings-service.js';
import { localCopyCommands, parseStoredCommands } from './task-service.js';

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
  execution: { taskId: number; status: string; isLocal: boolean; triggeredById: number | null };
}

/** The checks of one command in the period, newest first: in public runs, or in runs of a local copy. */
interface CommandChecks {
  latest: CheckRow;
  rows: CheckRow[];
  workspace: TaskWorkspace;
}

/**
 * Whose runs count: every run (the dashboard figures), public runs and the viewer's own local
 * runs (their report), or public runs only (the daily email).
 */
type Scope = { kind: 'all' } | { kind: 'viewer'; userId: number } | { kind: 'public' };

type Owner = { taskId: number; taskName: string; command: Command; workspace: TaskWorkspace };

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
    const { checks, drift } = await this.load(days, { kind: 'all' });
    return this.summarize(days, checks, drift);
  }

  /**
   * The selectors that need attention, worst first, for `viewerId` (public runs and their own
   * local runs; null: public runs only). Each item says where the command is: the viewer's local
   * copy or the task's current version, so the editor can open it there.
   */
  async report(days: number, viewerId: number | null): Promise<SelectorHealthReport> {
    const { checks, drift } = await this.load(days, viewerId === null ? { kind: 'public' } : { kind: 'viewer', userId: viewerId });
    const attention = [...checks.values()].filter(({ latest }) => statusOf(latest, drift) !== 'Healthy');
    const taskIds = [...new Set(attention.map(({ latest }) => latest.execution.taskId))];
    const locate = await this.commandLocator(taskIds);
    const locateLocal = viewerId === null ? null : await this.localCommandLocator(viewerId, taskIds);
    const items = await Promise.all(
      attention.map(async ({ latest, rows, workspace }): Promise<SelectorHealthItem> => {
        // A local run's command is in the viewer's local copy; when it is not there any more
        // (removed, or the copy was pushed), in the public versions.
        const owner = (workspace === 'local' ? locateLocal?.(latest.commandId, latest.execution.taskId) : null) ?? (await locate(latest.commandId, latest.execution.taskId));
        const scores = rows.map((row) => row.score).filter((score): score is number => score !== null);
        return {
          commandId: latest.commandId,
          taskId: owner?.taskId ?? null,
          taskName: owner?.taskName ?? null,
          workspace: owner?.workspace ?? workspace,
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
    // The published tasks: local drafts are their authors' own business.
    const report = await this.report(1, null);
    if (report.items.length === 0) return false;
    await this.mail.send({ to: recipients, subject: `Selector health: ${headline(report.summary)}`, text: reportText(report.summary, report.items) });
    return true;
  }

  /**
   * The selectors of these commands that need attention, for the warnings in the editor. In the
   * local workspace the viewer's runs of their copy come first (they show the draft's state),
   * then public runs; in the public workspace only public runs count.
   */
  async lookup(commandIds: readonly string[], workspace: TaskWorkspace, days: number, viewerId: number): Promise<CommandSelectorHealth[]> {
    if (commandIds.length === 0) return [];
    const scope: Scope = workspace === 'local' ? { kind: 'viewer', userId: viewerId } : { kind: 'public' };
    const { checks, drift } = await this.load(days, scope, commandIds);
    const found: CommandSelectorHealth[] = [];
    for (const commandId of new Set(commandIds)) {
      const entry = (workspace === 'local' ? checks.get(`local:${commandId}`) : undefined) ?? checks.get(`public:${commandId}`);
      if (!entry) continue;
      const status = statusOf(entry.latest, drift);
      if (status === 'Healthy') continue;
      const scores = entry.rows.map((row) => row.score).filter((score): score is number => score !== null);
      found.push({
        commandId,
        status,
        kind: entry.latest.kind as HealingKind,
        lastScore: entry.latest.score,
        minScore: scores.length > 0 ? Math.min(...scores) : null,
        runs: new Set(entry.rows.map((row) => row.executionId)).size,
        lastAt: entry.latest.createdAt.toISOString(),
        lastExecutionId: entry.latest.executionId.toString(),
        workspace: entry.workspace,
      });
    }
    return found;
  }

  private async load(days: number, scope: Scope, commandIds?: readonly string[]): Promise<{ checks: Map<string, CommandChecks>; drift: number }> {
    const since = new Date(Date.now() - days * DAY_MS);
    const runs =
      scope.kind === 'all' ? {} : scope.kind === 'public' ? { execution: { isLocal: false } } : { execution: { OR: [{ isLocal: false }, { isLocal: true, triggeredById: scope.userId }] } };
    const [rows, settings] = await Promise.all([
      this.prisma.elementCheck.findMany({
        where: { createdAt: { gte: since }, ...runs, ...(commandIds ? { commandId: { in: [...commandIds] } } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          executionId: true,
          commandId: true,
          line: true,
          kind: true,
          outcome: true,
          score: true,
          createdAt: true,
          execution: { select: { taskId: true, status: true, isLocal: true, triggeredById: true } },
        },
      }),
      this.settings.getMany(['healing.driftWarning']),
    ]);
    // A command of a local draft and the same command in the public version are separate entries.
    const checks = new Map<string, CommandChecks>();
    for (const row of rows) {
      const workspace: TaskWorkspace = row.execution.isLocal ? 'local' : 'public';
      const key = `${workspace}:${row.commandId}`;
      const seen = checks.get(key);
      if (seen) seen.rows.push(row);
      else checks.set(key, { latest: row, rows: [row], workspace });
    }
    return { checks, drift: settings['healing.driftWarning'] / 100 };
  }

  /** Finds a command in the user's local copy of the task that ran it (the draft of a pull, the version of a clone). */
  private async localCommandLocator(userId: number, taskIds: number[]) {
    const copies = await this.prisma.taskLocalCopy.findMany({
      where: { userId, taskId: { in: taskIds }, task: { isActive: true } },
      select: { taskId: true, kind: true, commandsJson: true, syntaxVersion: true, version: { select: { commandsJson: true, syntaxVersion: true } }, task: { select: { name: true } } },
    });
    const tasks = new Map(copies.map((copy) => [copy.taskId, { name: copy.task.name, commands: withCanonicalLineNumbers(localCopyCommands(copy)) }]));
    return (commandId: string, taskId: number): Owner | null => {
      const task = tasks.get(taskId);
      const found = task ? findNode(task.commands, commandId) : null;
      return task && found && !found.isClause ? { taskId, taskName: task.name, command: found.node as Command, workspace: 'local' } : null;
    };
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
    const load = async (where: object) => {
      const tasks = await this.prisma.task.findMany({ where: { isActive: true, currentVersionId: { not: null }, ...where }, select: { id: true, name: true, currentVersion: true } });
      return tasks.map((task) => ({ id: task.id, name: task.name, commands: withCanonicalLineNumbers(parseStoredCommands(task.currentVersion!)) }));
    };
    const roots = new Map((await load({ id: { in: taskIds } })).map((task) => [task.id, task]));
    let all: Awaited<ReturnType<typeof load>> | null = null;
    const find = (task: { id: number; name: string; commands: Command[] }, commandId: string): Owner | null => {
      const found = findNode(task.commands, commandId);
      return found && !found.isClause ? { taskId: task.id, taskName: task.name, command: found.node as Command, workspace: 'public' } : null;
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
