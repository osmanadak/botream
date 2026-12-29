/**
 * Pairing with the Botream Agent (see AgentAuthMessage in protocol.ts). The agent's port is open to
 * every Windows session of the machine; once paired, the extension talks only to a program that
 * proves it knows the key the agent issued, so pages and recordings never reach another program
 * listening there. Mirrors ExtensionPairings in the agent (Botream.Agent.Hosting).
 */
import type { AgentAuthMessage, ExtensionToAgent } from '../shared/protocol';

export interface StoredPairing {
  id: string;
  /** The key the agent issued (base64). */
  key: string;
}

/** Where the pairing is kept (chrome.storage.local in the service worker; a map in tests). */
export interface PairingStorage {
  get(): Promise<StoredPairing | undefined>;
  set(pairing: StoredPairing | undefined): Promise<void>;
}

function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function newNonce(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(16)));
}

/** HMAC-SHA256(key, "<role>|<first>|<second>") in base64, as the agent computes it. */
export async function proof(key: string, role: 'agent' | 'extension', first: string, second: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey('raw', fromBase64(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64(new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(`${role}|${first}|${second}`))));
}

export interface PairingStep {
  reply?: ExtensionToAgent;
  /** ok: talk to this agent; refused: it is not the agent this browser was paired with. */
  outcome?: 'ok' | 'refused';
}

/** The pairing step of one connection. */
export class PairingSession {
  private pairing: StoredPairing | undefined;
  private proven = false;

  constructor(
    private readonly storage: PairingStorage,
    private readonly nonce: string = newNonce(),
  ) {}

  async hello(version: string, browser: string): Promise<ExtensionToAgent> {
    this.pairing = await this.storage.get();
    return { type: 'hello', version, browser, nonce: this.nonce, ...(this.pairing ? { pairingId: this.pairing.id } : {}) };
  }

  async handle(message: AgentAuthMessage): Promise<PairingStep> {
    switch (message.type) {
      case 'auth:pair':
        // Only a browser that has no pairing yet takes one: whoever does not know our key must
        // not get to hand us a new one.
        if (this.pairing) return { outcome: 'refused' };
        this.pairing = { id: message.pairingId, key: message.key };
        this.proven = true;
        await this.storage.set(this.pairing);
        return {};
      case 'auth:challenge': {
        if (!this.pairing) return { outcome: 'refused' };
        const expected = await proof(this.pairing.key, 'agent', this.nonce, message.nonce);
        if (expected !== message.proof) return { outcome: 'refused' };
        this.proven = true;
        return { reply: { type: 'auth:response', proof: await proof(this.pairing.key, 'extension', message.nonce, this.nonce) } };
      }
      case 'auth:unknown':
        return { outcome: 'refused' };
      case 'auth:ok':
        return { outcome: this.proven ? 'ok' : 'refused' };
    }
  }
}

export function isAuthMessage(message: { type?: unknown }): message is AgentAuthMessage {
  return typeof message.type === 'string' && message.type.startsWith('auth:');
}
