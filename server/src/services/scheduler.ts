import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { FastifyBaseLogger } from 'fastify';

export type TriggerReason = 'schedule' | 'manual' | 'missed';

export interface ScheduledJob {
  id: number;
  cronExpression: string;
}

interface JobData {
  scheduleId: number;
  reason: TriggerReason;
}

const QUEUE_NAME = 'schedules';
const OPERATION_TIMEOUT_MS = 3000;

function schedulerId(scheduleId: number): string {
  return `schedule-${scheduleId}`;
}

async function withTimeout<T>(operation: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out (is Redis running?)`)), OPERATION_TIMEOUT_MS);
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * BullMQ side of schedules: one job scheduler (repeatable cron job) per active schedule, and a
 * worker that turns each fired job into a trigger. The database is the source of truth; every
 * time Redis (re)connects, the job schedulers are re-synced from it, so Redis being down only
 * delays triggers and never loses schedules.
 */
export class Scheduler {
  private readonly queueConnection: Redis;
  private readonly workerConnection: Redis;
  private readonly queue: Queue<JobData>;
  private worker: Worker<JobData> | null = null;
  private trigger: ((scheduleId: number, reason: TriggerReason) => Promise<void>) | null = null;
  private loadActive: (() => Promise<ScheduledJob[]>) | null = null;
  private connected = false;
  private warnedOffline = false;

  constructor(
    redisUrl: string,
    prefix: string,
    private readonly timeZone: string,
    private readonly log: FastifyBaseLogger,
  ) {
    // The producer fails fast while Redis is down (API calls must not hang); the worker waits.
    this.queueConnection = new Redis(redisUrl, { maxRetriesPerRequest: null, enableOfflineQueue: false, lazyConnect: true });
    this.workerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    this.queue = new Queue<JobData>(QUEUE_NAME, { connection: this.queueConnection, prefix });
    this.queue.on('error', (error) => this.onRedisError(error));
    this.queueConnection.on('ready', () => void this.onReady());
    this.queueConnection.on('close', () => {
      if (this.connected) this.log.warn('Scheduler lost its Redis connection; schedules resume when it is back');
      this.connected = false;
    });
    this.prefix = prefix;
  }

  private readonly prefix: string;

  get available(): boolean {
    return this.connected;
  }

  /** Round trip to Redis (throws while it is unreachable). */
  async ping(): Promise<void> {
    if (!this.connected) throw new Error('Not connected to Redis');
    await this.queueConnection.ping();
  }

  /**
   * Starts the worker and the connection. `trigger` runs a schedule; `loadActive` lists the
   * active schedules for the re-sync on every (re)connect.
   */
  async start(trigger: (scheduleId: number, reason: TriggerReason) => Promise<void>, loadActive: () => Promise<ScheduledJob[]>): Promise<void> {
    this.trigger = trigger;
    this.loadActive = loadActive;
    this.worker = new Worker<JobData>(QUEUE_NAME, (job) => this.process(job), {
      connection: this.workerConnection,
      prefix: this.prefix,
      concurrency: 5,
    });
    this.worker.on('error', (error) => this.onRedisError(error));
    this.worker.on('failed', (job, error) => this.log.error({ err: error, scheduleId: job?.data.scheduleId }, 'Schedule trigger failed'));
    await Promise.allSettled([this.queueConnection.connect(), this.workerConnection.connect()]);
  }

  /** Creates or replaces the cron job of a schedule (removes it when inactive). */
  async upsert(schedule: ScheduledJob & { isActive: boolean }): Promise<void> {
    if (!schedule.isActive) return this.remove(schedule.id);
    if (!this.connected) return; // synced on reconnect
    try {
      await withTimeout(
        this.queue.upsertJobScheduler(
          schedulerId(schedule.id),
          { pattern: schedule.cronExpression, tz: this.timeZone },
          { name: 'run', data: { scheduleId: schedule.id, reason: 'schedule' }, opts: { removeOnComplete: 100, removeOnFail: 100 } },
        ),
        'Updating the schedule in Redis',
      );
    } catch (error) {
      this.log.warn({ err: error, scheduleId: schedule.id }, 'Could not update the schedule in Redis; it is re-synced on reconnect');
    }
  }

  async remove(scheduleId: number): Promise<void> {
    if (!this.connected) return;
    try {
      await withTimeout(this.queue.removeJobScheduler(schedulerId(scheduleId)), 'Removing the schedule from Redis');
    } catch (error) {
      this.log.warn({ err: error, scheduleId }, 'Could not remove the schedule from Redis; it is re-synced on reconnect');
    }
  }

  /** Runs a schedule now, through the queue when possible (otherwise directly). */
  async runNow(scheduleId: number): Promise<void> {
    if (this.connected) {
      try {
        await withTimeout(this.queue.add('run', { scheduleId, reason: 'manual' }, { removeOnComplete: 100, removeOnFail: 100 }), 'Queueing the run');
        return;
      } catch (error) {
        this.log.warn({ err: error, scheduleId }, 'Could not queue the run; running it directly');
      }
    }
    await this.trigger?.(scheduleId, 'manual');
  }

  /** Queues a catch-up run for a trigger that was missed while the server or Redis was down. */
  async runMissed(scheduleId: number): Promise<void> {
    await withTimeout(this.queue.add('run', { scheduleId, reason: 'missed' }, { removeOnComplete: 100, removeOnFail: 100 }), 'Queueing the missed run');
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.worker?.close(), this.queue.close()]);
    this.queueConnection.disconnect();
    this.workerConnection.disconnect();
  }

  private async process(job: Job<JobData>): Promise<void> {
    await this.trigger?.(job.data.scheduleId, job.data.reason);
  }

  /** Makes Redis match the database: one job scheduler per active schedule, nothing else. */
  private async onReady(): Promise<void> {
    this.connected = true;
    this.warnedOffline = false;
    if (!this.loadActive) return;
    try {
      const active = await this.loadActive();
      const wanted = new Set(active.map((schedule) => schedulerId(schedule.id)));
      const existing = await withTimeout(this.queue.getJobSchedulers(0, -1), 'Reading the schedules in Redis');
      for (const scheduler of existing) {
        if (scheduler.key && !wanted.has(scheduler.key)) await this.queue.removeJobScheduler(scheduler.key);
      }
      for (const schedule of active) await this.upsert({ ...schedule, isActive: true });
      this.log.info({ schedules: active.length }, 'Scheduler connected to Redis');
    } catch (error) {
      this.log.error({ err: error }, 'Scheduler sync failed');
    }
  }

  private onRedisError(error: Error): void {
    // ioredis keeps reconnecting; say it once instead of on every attempt.
    if (this.warnedOffline) return;
    this.warnedOffline = true;
    this.log.warn({ err: error.message }, 'Scheduler cannot reach Redis; schedules will not fire until it is available');
  }
}
