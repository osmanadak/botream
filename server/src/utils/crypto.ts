import { createHash, randomBytes } from 'node:crypto';

/** Cryptographically random, URL-safe token. */
export function generateOpaqueToken(byteLength = 48): string {
  return randomBytes(byteLength).toString('base64url');
}

/** SHA-256 hex digest, used to store tokens without keeping the raw value. */
export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
