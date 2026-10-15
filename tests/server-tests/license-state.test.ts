import { describe, expect, it } from 'vitest';
import { LicenseStateKeeper, licenseStateSecret, openState, sealState, type LicenseStateStore } from '../../server/src/licensing/license-state.js';

const SECRET = licenseStateSecret('machine-a');
const START = new Date('2026-10-12T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

class MemoryStore implements LicenseStateStore {
  constructor(
    readonly name: string,
    public value: string | null = null,
  ) {}
  async read(): Promise<string | null> {
    return this.value;
  }
  async write(value: string): Promise<void> {
    this.value = value;
  }
}

function keeper(database: MemoryStore, machine: MemoryStore[], earliest: Date | null = null, warnings: string[] = []) {
  return new LicenseStateKeeper({ database, machine, secret: SECRET, earliestStart: async () => earliest, warn: (message) => warnings.push(message) });
}

describe('license state', () => {
  it('is sealed for one machine: edited or foreign copies do not open', () => {
    const sealed = sealState({ trialStartedAt: START, lastSeenAt: START }, SECRET);
    expect(openState(sealed, SECRET)).toEqual({ trialStartedAt: START, lastSeenAt: START });
    expect(openState(sealed, licenseStateSecret('machine-b'))).toBeNull();
    expect(openState(sealed.replace('2026-10-12', '2026-12-12'), SECRET)).toBeNull();
    expect(openState('2026-10-12T10:00:00.000Z', SECRET)).toBeNull();
  });

  it('writes the first start everywhere and keeps the trial when one copy is deleted or edited', async () => {
    const database = new MemoryStore('database');
    const file = new MemoryStore('file');
    const registry = new MemoryStore('registry');
    expect((await keeper(database, [file, registry]).current(START)).trialStartedAt).toEqual(START);
    expect(openState(file.value, SECRET)?.trialStartedAt).toEqual(START);
    expect(registry.value).toBe(database.value);

    // The database row is deleted and the file replaced with a later date: the registry still knows.
    database.value = null;
    file.value = sealState({ trialStartedAt: new Date(START.getTime() + 40 * DAY), lastSeenAt: new Date(START.getTime() + 40 * DAY) }, licenseStateSecret('other'));
    const later = new Date(START.getTime() + 40 * DAY);
    const state = await keeper(database, [file, registry]).current(later);
    expect(state.trialStartedAt).toEqual(START);
    expect(openState(database.value, SECRET)?.trialStartedAt).toEqual(START);
    expect(openState(file.value, SECRET)?.trialStartedAt).toEqual(START);
  });

  it('cannot restart the trial by deleting every copy: the oldest user sets the earliest start', async () => {
    const created = new Date(START.getTime() - 60 * DAY);
    expect((await keeper(new MemoryStore('database'), [new MemoryStore('file')], created).current(START)).trialStartedAt).toEqual(created);
  });

  it('takes the plain date older versions wrote to the database and seals it', async () => {
    const database = new MemoryStore('database', '2026-09-01T08:00:00.000Z');
    const state = await keeper(database, []).current(START);
    expect(state.trialStartedAt).toEqual(new Date('2026-09-01T08:00:00.000Z'));
    expect(openState(database.value, SECRET)?.trialStartedAt).toEqual(new Date('2026-09-01T08:00:00.000Z'));
  });

  it('judges expiry by the last time seen when the clock is turned back', async () => {
    const database = new MemoryStore('database');
    const file = new MemoryStore('file');
    const warnings: string[] = [];
    const keep = keeper(database, [file], null, warnings);
    await keep.current(START);
    const late = new Date(START.getTime() + 45 * DAY);
    expect((await keep.current(late)).now).toEqual(late);

    // Back to the first week, also after a restart.
    const back = new Date(START.getTime() + 5 * DAY);
    expect((await keep.current(back)).now).toEqual(late);
    expect((await keeper(database, [file]).current(back)).now).toEqual(late);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/is behind the last time seen/);

    // A few minutes behind (clock sync) is no turning back; the clock is used when it is ahead.
    const ahead = new Date(late.getTime() + DAY);
    expect((await keep.current(ahead)).now).toEqual(ahead);
  });

  it('saves the last time seen at most every ten minutes', async () => {
    const database = new MemoryStore('database');
    let writes = 0;
    const counted: LicenseStateStore = { name: 'file', read: async () => null, write: async () => void writes++ };
    const keep = new LicenseStateKeeper({ database, machine: [counted], secret: SECRET, earliestStart: async () => null });
    await keep.current(START);
    await keep.current(new Date(START.getTime() + 60_000));
    await keep.current(new Date(START.getTime() + 5 * 60_000));
    expect(writes).toBe(1);
    await keep.current(new Date(START.getTime() + 11 * 60_000));
    expect(writes).toBe(2);
  });
});
