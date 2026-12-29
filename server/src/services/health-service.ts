import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import type { ComponentHealth, HealthState, SystemHealth } from '@botream/shared';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import type { Scheduler } from './scheduler.js';

const CHECK_TIMEOUT_MS = 3000;
/** Slower answers than this mark a component as degraded. */
const SLOW_MS = 500;

async function timed(check: () => Promise<unknown>): Promise<ComponentHealth> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`No answer within ${CHECK_TIMEOUT_MS / 1000} s`)), CHECK_TIMEOUT_MS);
      }),
    ]);
    const latencyMs = Math.round((performance.now() - started) * 10) / 10;
    return { status: latencyMs > SLOW_MS ? 'degraded' : 'ok', latencyMs, message: latencyMs > SLOW_MS ? 'Responding slowly' : null };
  } catch (error) {
    return { status: 'down', latencyMs: null, message: error instanceof Error ? error.message : 'Unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/** Detailed health for administrators: SQL Server, the scheduler, the Node process and live connections. */
export class HealthService {
  private readonly loopDelay: IntervalHistogram;
  private lastCpu = process.cpuUsage();
  private lastCpuAt = performance.now();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly scheduler: Scheduler,
    private readonly hub: RealtimeHub,
    private readonly schedulerEnabled: boolean,
  ) {
    this.loopDelay = monitorEventLoopDelay({ resolution: 20 });
    this.loopDelay.enable();
  }

  stop(): void {
    this.loopDelay.disable();
  }

  async check(): Promise<SystemHealth> {
    const [database, scheduler, activeSchedules] = await Promise.all([
      timed(() => this.prisma.$queryRaw`SELECT 1`),
      this.schedulerEnabled
        ? timed(() => this.scheduler.ping())
        : Promise.resolve<ComponentHealth>({ status: 'disabled', latencyMs: null, message: 'The scheduler is turned off on this server' }),
      this.prisma.schedule.count({ where: { isActive: true } }).catch(() => 0),
    ]);

    const memory = process.memoryUsage();
    // Average event loop delay since the previous check (NaN before the first sample).
    const loopDelayMs = Number.isFinite(this.loopDelay.mean) ? Math.round((this.loopDelay.mean / 1e6) * 10) / 10 : 0;
    this.loopDelay.reset();
    return {
      status: overall([database.status, scheduler.status]),
      checkedAt: new Date().toISOString(),
      database,
      process: {
        nodeVersion: process.version,
        platform: `${process.platform} ${process.arch}`,
        pid: process.pid,
        uptimeSeconds: Math.round(process.uptime()),
        memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal },
        cpuPercent: this.cpuPercent(),
        eventLoopDelayMs: loopDelayMs,
      },
      realtime: { connectedAgents: this.hub.connectedAgentIds().length, monitorClients: this.hub.monitorClientCount() },
      scheduler: { ...scheduler, activeSchedules },
    };
  }

  /** CPU used by this process since the previous check, as a share of one core. */
  private cpuPercent(): number {
    const now = performance.now();
    const usage = process.cpuUsage(this.lastCpu);
    const elapsedMicros = (now - this.lastCpuAt) * 1000;
    this.lastCpu = process.cpuUsage();
    this.lastCpuAt = now;
    return elapsedMicros > 0 ? Math.round(((usage.user + usage.system) / elapsedMicros) * 1000) / 10 : 0;
  }
}

/** The database is essential; the scheduler only affects schedules. */
function overall([database, scheduler]: [HealthState, HealthState]): HealthState {
  if (database === 'down') return 'down';
  if (database === 'degraded' || scheduler === 'down' || scheduler === 'degraded') return 'degraded';
  return 'ok';
}
