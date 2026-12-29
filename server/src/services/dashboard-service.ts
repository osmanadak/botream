import type { DashboardStats } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { AuthUser } from '../utils/jwt.js';
import type { AgentService } from './agent-service.js';
import { visibleTo } from './execution-service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const FINISHED = ['Completed', 'Failed', 'Cancelled'] as const;

/** Local calendar day (server time zone), e.g. 2026-09-26. */
function dayKey(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

/**
 * Metrics for the dashboard, over the executions the user may see. The period's runs are
 * aggregated in memory, which is fine for the volumes of a single RPA installation.
 */
export class DashboardService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly agents: AgentService,
  ) {}

  async stats(user: AuthUser, days: number): Promise<DashboardStats> {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (days - 1));
    const visible = visibleTo(user);

    const [agents, active, runs, schedules, nextSchedule] = await Promise.all([
      this.agents.list(),
      this.prisma.execution.groupBy({ by: ['status'], where: { ...visible, status: { in: ['Pending', 'Running'] } }, _count: { _all: true } }),
      this.prisma.execution.findMany({
        where: { ...visible, createdAt: { gte: start }, status: { in: [...FINISHED] } },
        select: { createdAt: true, completedAt: true, status: true, durationMs: true, taskId: true, task: { select: { name: true } } },
      }),
      this.prisma.schedule.count({ where: { isActive: true } }),
      this.prisma.schedule.findFirst({ where: { isActive: true, nextRunAt: { not: null } }, orderBy: { nextRunAt: 'asc' }, select: { nextRunAt: true } }),
    ]);

    const daily = new Map<string, { completed: number; failed: number; cancelled: number; durationTotal: number; durationCount: number }>();
    for (let offset = 0; offset < days; offset++) {
      daily.set(dayKey(new Date(start.getTime() + offset * DAY_MS + DAY_MS / 2)), { completed: 0, failed: 0, cancelled: 0, durationTotal: 0, durationCount: 0 });
    }
    const last24h = { total: 0, completed: 0, failed: 0, cancelled: 0 };
    const failures = new Map<number, { taskName: string; failures: number }>();
    let durationTotal = 0;
    let durationCount = 0;

    for (const run of runs) {
      const bucket = daily.get(dayKey(run.createdAt));
      const key = run.status === 'Completed' ? 'completed' : run.status === 'Failed' ? 'failed' : 'cancelled';
      if (bucket) bucket[key]++;
      if (now.getTime() - (run.completedAt ?? run.createdAt).getTime() <= DAY_MS) {
        last24h.total++;
        last24h[key]++;
      }
      if (run.status === 'Failed') {
        const entry = failures.get(run.taskId) ?? { taskName: run.task.name, failures: 0 };
        entry.failures++;
        failures.set(run.taskId, entry);
      }
      if (run.status === 'Completed' && run.durationMs !== null) {
        durationTotal += run.durationMs;
        durationCount++;
        if (bucket) {
          bucket.durationTotal += run.durationMs;
          bucket.durationCount++;
        }
      }
    }

    const completed = runs.filter((run) => run.status === 'Completed').length;
    const count = (status: string) => active.find((group) => group.status === status)?._count._all ?? 0;
    return {
      days,
      agents: {
        total: agents.length,
        online: agents.filter((agent) => agent.status === 'Online').length,
        busy: agents.filter((agent) => agent.status === 'Busy').length,
        offline: agents.filter((agent) => agent.status === 'Offline').length,
      },
      running: count('Running'),
      pending: count('Pending'),
      last24h,
      successRate: runs.length > 0 ? completed / runs.length : null,
      averageDurationMs: durationCount > 0 ? Math.round(durationTotal / durationCount) : null,
      daily: [...daily].map(([date, { completed, failed, cancelled, durationTotal: total, durationCount: n }]) => ({
        date,
        completed,
        failed,
        cancelled,
        averageDurationMs: n > 0 ? Math.round(total / n) : null,
      })),
      topFailures: [...failures]
        .map(([taskId, entry]) => ({ taskId, ...entry }))
        .sort((a, b) => b.failures - a.failures)
        .slice(0, 5),
      schedules: { active: schedules, nextRunAt: nextSchedule?.nextRunAt?.toISOString() ?? null },
    };
  }
}
