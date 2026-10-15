import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Lowest gap between two saves of the last time seen (a save on every request is not needed). */
const LAST_SEEN_STEP_MS = 10 * 60 * 1000;
/** How far the clock may be behind the last time seen before it counts as turned back (clock sync, small corrections). */
const CLOCK_SLACK_MS = 5 * 60 * 1000;

/** When the trial started and the latest time the server has seen. */
export interface LicenseStateRecord {
  trialStartedAt: Date;
  lastSeenAt: Date;
}

/** A place that keeps the sealed state (the database, a file, the registry). */
export interface LicenseStateStore {
  readonly name: string;
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
}

/** The key that seals the state: from the machine id (never shown), so a seal only fits this server. */
export function licenseStateSecret(machineId: string): Buffer {
  return createHash('sha256').update(`botream-license-state:v1:${machineId.trim().toLowerCase()}`, 'utf8').digest();
}

function mac(trialStartedAt: string, lastSeenAt: string, secret: Buffer): string {
  return createHmac('sha256', secret).update(`v1|${trialStartedAt}|${lastSeenAt}`, 'utf8').digest('base64url');
}

export function sealState(record: LicenseStateRecord, secret: Buffer): string {
  const trialStartedAt = record.trialStartedAt.toISOString();
  const lastSeenAt = record.lastSeenAt.toISOString();
  return JSON.stringify({ v: 1, trialStartedAt, lastSeenAt, mac: mac(trialStartedAt, lastSeenAt, secret) });
}

/** The state in a sealed text, or null when it is missing, edited or sealed on another machine. */
export function openState(text: string | null, secret: Buffer): LicenseStateRecord | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    if (value.v !== 1 || typeof value.trialStartedAt !== 'string' || typeof value.lastSeenAt !== 'string' || typeof value.mac !== 'string') return null;
    const expected = Buffer.from(mac(value.trialStartedAt, value.lastSeenAt, secret));
    const actual = Buffer.from(value.mac);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    const trialStartedAt = new Date(value.trialStartedAt);
    const lastSeenAt = new Date(value.lastSeenAt);
    return Number.isNaN(trialStartedAt.getTime()) || Number.isNaN(lastSeenAt.getTime()) ? null : { trialStartedAt, lastSeenAt };
  } catch {
    return null;
  }
}

/** Before sealing: a plain date (what older versions wrote to the database) is still a trial start. */
function legacyTrialStart(text: string | null): Date | null {
  if (!text || text.trimStart().startsWith('{')) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A file next to the server settings (%ProgramData%\Botream\Server). */
export class FileStateStore implements LicenseStateStore {
  readonly name: string;
  constructor(private readonly path: string) {
    this.name = path;
  }
  async read(): Promise<string | null> {
    try {
      return (await readFile(this.path, 'utf8')).trim() || null;
    } catch {
      return null;
    }
  }
  async write(value: string): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, value, 'utf8');
  }
}

/** A value under HKLM\SOFTWARE\Botream\Server\License (the installer lets the service account write there). */
export class RegistryStateStore implements LicenseStateStore {
  readonly name = 'HKLM\\SOFTWARE\\Botream\\Server\\License\\State';
  private readonly key = 'HKLM\\SOFTWARE\\Botream\\Server\\License';
  async read(): Promise<string | null> {
    try {
      const { stdout } = await run('reg.exe', ['query', this.key, '/v', 'State', '/reg:64'], { windowsHide: true });
      return /State\s+REG_SZ\s+(.+)/i.exec(stdout)?.[1]?.trim() ?? null;
    } catch {
      return null;
    }
  }
  async write(value: string): Promise<void> {
    await run('reg.exe', ['add', this.key, '/v', 'State', '/t', 'REG_SZ', '/d', value, '/f', '/reg:64'], { windowsHide: true });
  }
}

/** The stores outside the database on this machine. */
export function machineStateStores(): LicenseStateStore[] {
  if (process.platform !== 'win32') return [new FileStateStore('/var/lib/botream/server/state.dat')];
  return [new FileStateStore(join(process.env.ProgramData ?? 'C:\\ProgramData', 'Botream', 'Server', 'state.dat')), new RegistryStateStore()];
}

export interface LicenseStateKeeperOptions {
  /** The database store: read on every check (it is the one shared by every server on the database). */
  database: LicenseStateStore;
  /** Stores on this machine: read once, then kept in step. */
  machine: readonly LicenseStateStore[];
  secret: Buffer;
  /** The earliest the trial can have started, from the data (the oldest user, created at installation). */
  earliestStart: () => Promise<Date | null>;
  warn?: (message: string) => void;
}

/**
 * Keeps when the trial started and the latest time seen, sealed with a key from the machine id,
 * in the database and on the machine (a file and the registry). The earliest trial start and the
 * latest time seen of all valid copies count, so deleting or editing one copy does not restart the
 * trial; copies that are missing or differ are written again. Expiry is judged by the latest time
 * seen when the clock is behind it, so turning the clock back does not bring a license back.
 */
export class LicenseStateKeeper {
  private machineValues: Map<LicenseStateStore, string | null> | null = null;
  private warnedClock = false;
  /** Stores already reported as not writable (reported once, not on every save). */
  private readonly warnedStores = new Set<LicenseStateStore>();

  constructor(private readonly options: LicenseStateKeeperOptions) {}

  /** The trial start and the time to judge expiry by, saving the state where needed. */
  async current(now: Date): Promise<{ trialStartedAt: Date; now: Date }> {
    const { database, secret } = this.options;
    const databaseValue = await database.read();
    const machineValues = await this.readMachine();
    const values = [databaseValue, ...machineValues.values()];
    const records = values.map((value) => openState(value, secret)).filter((record): record is LicenseStateRecord => record !== null);

    const starts = [...records.map((record) => record.trialStartedAt), legacyTrialStart(databaseValue), await this.options.earliestStart().catch(() => null)].filter(
      (date): date is Date => date !== null,
    );
    const trialStartedAt = new Date(Math.min(now.getTime(), ...starts.map((date) => date.getTime())));
    const lastSeen = Math.max(trialStartedAt.getTime(), ...records.map((record) => record.lastSeenAt.getTime()));

    if (now.getTime() < lastSeen - CLOCK_SLACK_MS && !this.warnedClock) {
      this.warnedClock = true;
      this.options.warn?.(`The clock of this server (${now.toISOString()}) is behind the last time seen (${new Date(lastSeen).toISOString()}); the license is judged by the last time seen`);
    }
    const judged = new Date(Math.max(now.getTime(), lastSeen));

    // Save when a copy is missing or differs, or when time moved on far enough.
    const latest = records.find((record) => record.trialStartedAt.getTime() === trialStartedAt.getTime() && record.lastSeenAt.getTime() === lastSeen);
    const moveOn = judged.getTime() - lastSeen >= LAST_SEEN_STEP_MS;
    const kept = latest && !moveOn ? values.find((candidate) => sameRecord(openState(candidate, secret), latest)) : undefined;
    const value = kept ?? sealState({ trialStartedAt, lastSeenAt: judged }, secret);
    await this.save(database, databaseValue, value);
    for (const [store, current] of machineValues) await this.save(store, current, value);
    return { trialStartedAt, now: judged };
  }

  private async readMachine(): Promise<Map<LicenseStateStore, string | null>> {
    if (!this.machineValues) {
      this.machineValues = new Map();
      for (const store of this.options.machine) this.machineValues.set(store, await store.read());
    }
    return this.machineValues;
  }

  private async save(store: LicenseStateStore, current: string | null, value: string): Promise<void> {
    if (current === value) return;
    try {
      await store.write(value);
      if (this.machineValues?.has(store)) this.machineValues.set(store, value);
    } catch (error) {
      if (this.warnedStores.has(store)) return;
      this.warnedStores.add(store);
      this.options.warn?.(`The license state could not be saved to ${store.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function sameRecord(a: LicenseStateRecord | null, b: LicenseStateRecord): boolean {
  return a !== null && a.trialStartedAt.getTime() === b.trialStartedAt.getTime() && a.lastSeenAt.getTime() === b.lastSeenAt.getTime();
}
