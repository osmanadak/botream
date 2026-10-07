import type { FastifyBaseLogger } from 'fastify';

/** `retry`: another attempt of a run that waits for a free agent. */
export type TriggerReason = 'schedule' | 'manual' | 'missed' | 'retry';

/** Longest pause between two checks, so a change made elsewhere (another server, SQL) is picked up. */
const MAX_WAIT_MS = 30_000;
/** Shortest pause, so a stream of due schedules never turns into a busy loop. */
const MIN_WAIT_MS = 200;
/** The scheduler counts as unavailable when its checks keep failing for this long. */
const STALE_AFTER_MS = 3 * MAX_WAIT_MS;

/**
 * Timer loop of the schedules. It sleeps until the next schedule is due (at most 30 s), then
 * lets `processDue` start whatever is due; `wake()` shortens the wait after a schedule changed.
 * Schedules live only in SQL Server, so there is nothing else to install or keep in sync.
 */
export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private processDue: (() => Promise<Date | null>) | null = null;
  private stopped = false;
  private lastSuccessAt = 0;
  private lastError: string | null = null;

  constructor(private readonly log: FastifyBaseLogger) {}

  /** The loop runs and its last check succeeded recently. */
  get available(): boolean {
    return this.processDue !== null && !this.stopped && Date.now() - this.lastSuccessAt < STALE_AFTER_MS;
  }

  /** Throws with the reason when the scheduler is not working (for the health page). */
  ping(): Promise<void> {
    if (this.processDue === null || this.stopped) return Promise.reject(new Error('The scheduler is not running'));
    if (!this.available) return Promise.reject(new Error(this.lastError ?? 'The scheduler has not checked for due schedules recently'));
    return Promise.resolve();
  }

  /**
   * Starts the loop. `processDue` starts the due schedules and returns when the next one is
   * due (null: none), which is when the loop looks again.
   */
  async start(processDue: () => Promise<Date | null>): Promise<void> {
    this.processDue = processDue;
    this.stopped = false;
    await this.tick();
  }

  /** Checks again right away (a schedule was created, changed or resumed). */
  wake(): void {
    if (!this.processDue || this.stopped) return;
    if (this.running) {
      // A check is in progress: look again as soon as it has finished.
      void this.running.then(() => this.wake());
      return;
    }
    this.plan(0);
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    await this.running;
  }

  private plan(delayMs: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), Math.min(Math.max(delayMs, 0), MAX_WAIT_MS));
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    const processDue = this.processDue;
    if (!processDue || this.stopped || this.running) return;
    const check = this.check(processDue);
    this.running = check.then(() => undefined);
    const next = await check;
    this.running = null;
    if (this.lastError) this.plan(MAX_WAIT_MS / 3);
    else this.plan(next === null ? MAX_WAIT_MS : Math.max(next.getTime() - Date.now(), MIN_WAIT_MS));
  }

  /** One pass over the due schedules; returns when the next one is due. */
  private async check(processDue: () => Promise<Date | null>): Promise<Date | null> {
    try {
      const next = await processDue();
      if (this.lastError) this.log.info('Scheduler works again');
      this.lastSuccessAt = Date.now();
      this.lastError = null;
      return next;
    } catch (error) {
      // Say it once, not on every retry (e.g. while SQL Server is down).
      if (this.lastError === null) this.log.error({ err: error }, 'Scheduler could not check the schedules; it keeps retrying');
      this.lastError = error instanceof Error ? error.message : String(error);
      return null;
    }
  }
}
