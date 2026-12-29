import { createHmac, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PairingSession, proof, type PairingStorage, type StoredPairing } from '../../extension/src/background/pairing';

function memoryStorage(initial?: StoredPairing): PairingStorage & { value: StoredPairing | undefined } {
  return {
    value: initial,
    async get() {
      return this.value;
    },
    async set(pairing) {
      this.value = pairing;
    },
  };
}

/** What the agent computes (ExtensionPairings.Proof in Botream.Agent.Hosting). */
function agentProof(key: string, role: string, first: string, second: string): string {
  return createHmac('sha256', Buffer.from(key, 'base64')).update(`${role}|${first}|${second}`).digest('base64');
}

const key = randomBytes(32).toString('base64');

describe('pairing with the agent', () => {
  it('computes proofs exactly as the agent does', async () => {
    expect(await proof(key, 'agent', 'n1', 'n2')).toBe(agentProof(key, 'agent', 'n1', 'n2'));
    expect(await proof(key, 'extension', 'n2', 'n1')).toBe(agentProof(key, 'extension', 'n2', 'n1'));
  });

  it('keeps the pairing a first agent issues', async () => {
    const storage = memoryStorage();
    const session = new PairingSession(storage, 'mine');
    expect(await session.hello('0.3.0', 'Chrome')).toEqual({ type: 'hello', version: '0.3.0', browser: 'Chrome', nonce: 'mine' });
    expect(await session.handle({ type: 'auth:pair', pairingId: 'p1', key })).toEqual({});
    expect(storage.value).toEqual({ id: 'p1', key });
    expect(await session.handle({ type: 'auth:ok' })).toEqual({ outcome: 'ok' });
  });

  it('accepts auth:ok that arrives while the new pairing is still being stored', async () => {
    let release: () => void = () => undefined;
    const slow: PairingStorage = {
      async get() {
        return undefined;
      },
      set: () => new Promise<void>((resolve) => (release = resolve)),
    };
    const session = new PairingSession(slow, 'mine');
    await session.hello('0.3.0', 'Chrome');
    const paired = session.handle({ type: 'auth:pair', pairingId: 'p1', key });
    expect(await session.handle({ type: 'auth:ok' })).toEqual({ outcome: 'ok' });
    release();
    expect(await paired).toEqual({});
  });

  it('talks to a paired agent only once it proved it knows the key, and proves itself', async () => {
    const session = new PairingSession(memoryStorage({ id: 'p1', key }), 'mine');
    expect(await session.hello('0.3.0', 'Chrome')).toMatchObject({ pairingId: 'p1', nonce: 'mine' });
    const step = await session.handle({ type: 'auth:challenge', nonce: 'theirs', proof: agentProof(key, 'agent', 'mine', 'theirs') });
    expect(step.reply).toEqual({ type: 'auth:response', proof: agentProof(key, 'extension', 'theirs', 'mine') });
    expect(await session.handle({ type: 'auth:ok' })).toEqual({ outcome: 'ok' });
  });

  it('refuses a program that does not know the key, offers a new pairing, or skips the proof', async () => {
    const storage = memoryStorage({ id: 'p1', key });
    const wrongProof = new PairingSession(storage, 'mine');
    await wrongProof.hello('0.3.0', 'Chrome');
    expect(await wrongProof.handle({ type: 'auth:challenge', nonce: 'theirs', proof: agentProof(randomBytes(32).toString('base64'), 'agent', 'mine', 'theirs') })).toEqual({ outcome: 'refused' });

    // Whoever does not know the pairing must not replace it with its own.
    const newPairing = new PairingSession(storage, 'mine');
    await newPairing.hello('0.3.0', 'Chrome');
    expect(await newPairing.handle({ type: 'auth:pair', pairingId: 'evil', key: randomBytes(32).toString('base64') })).toEqual({ outcome: 'refused' });
    expect(storage.value).toEqual({ id: 'p1', key });

    const skipped = new PairingSession(storage, 'mine');
    await skipped.hello('0.3.0', 'Chrome');
    expect(await skipped.handle({ type: 'auth:ok' })).toEqual({ outcome: 'refused' });
    expect(await skipped.handle({ type: 'auth:unknown' })).toEqual({ outcome: 'refused' });
  });
});
