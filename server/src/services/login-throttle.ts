/**
 * Failed sign-ins per user name, so a password cannot be guessed from many addresses at once (the
 * per-address rate limit alone does not stop that). The first few failures are free; after that
 * each failure makes the name wait longer, up to a quarter of an hour. Names that do not exist
 * are counted the same way, so the wait reveals nothing about which accounts exist. In memory:
 * a restart forgets the counts.
 */
export interface LoginThrottleOptions {
  /** Failures allowed before waiting starts. */
  freeFailures?: number;
  /** The first wait; it doubles with each further failure. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Names remembered at most (the oldest are forgotten first). */
  maxEntries?: number;
  now?: () => number;
}

interface Entry {
  failures: number;
  blockedUntil: number;
  lastFailure: number;
}

export class LoginThrottle {
  private readonly entries = new Map<string, Entry>();
  private readonly freeFailures: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: LoginThrottleOptions = {}) {
    this.freeFailures = options.freeFailures ?? 5;
    this.baseDelayMs = options.baseDelayMs ?? 30_000;
    this.maxDelayMs = options.maxDelayMs ?? 15 * 60_000;
    this.maxEntries = options.maxEntries ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  /** How long the name must still wait (0: it may try now). */
  waitMs(username: string): number {
    const entry = this.current(key(username));
    return entry ? Math.max(0, entry.blockedUntil - this.now()) : 0;
  }

  fail(username: string): void {
    const name = key(username);
    const now = this.now();
    const entry = this.current(name) ?? { failures: 0, blockedUntil: 0, lastFailure: now };
    entry.failures += 1;
    entry.lastFailure = now;
    const over = entry.failures - this.freeFailures;
    if (over > 0) entry.blockedUntil = now + Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** (over - 1));
    // Re-inserted so the map stays ordered by the last failure.
    this.entries.delete(name);
    this.entries.set(name, entry);
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
  }

  succeed(username: string): void {
    this.entries.delete(key(username));
  }

  /** An entry is forgotten once the longest wait has passed since its last failure. */
  private current(name: string): Entry | undefined {
    const entry = this.entries.get(name);
    if (entry && this.now() - entry.lastFailure > this.maxDelayMs) {
      this.entries.delete(name);
      return undefined;
    }
    return entry;
  }
}

/** `DOMAIN\Name`, `name@domain` and `NAME` are one account for the count. */
function key(username: string): string {
  const trimmed = username.trim().toLowerCase();
  const slash = trimmed.lastIndexOf('\\');
  const plain = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  const at = plain.indexOf('@');
  return at > 0 ? plain.slice(0, at) : plain;
}
