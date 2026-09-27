import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Compares a secret without leaking through timing how much of it matched. */
export function secretsMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Cryptographically random, URL-safe token. */
export function generateOpaqueToken(byteLength = 48): string {
  return randomBytes(byteLength).toString('base64url');
}

/** SHA-256 hex digest, used to store tokens without keeping the raw value. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
