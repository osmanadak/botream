import { createPublicKey, verify, type KeyObject } from 'node:crypto';

/**
 * The public key agent installers are signed with on the build machine (tools/Botream.UpdateSigner;
 * the private key never leaves that machine's user). Same as installer/update-signing-public-key.pem
 * and the agent's UpdatePackageSignature.PublicKeyPem.
 */
export const UPDATE_SIGNING_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEPjU62nYKuChPAvFVDkHxWYPXjRcU
PuYL6fYGBdYeMfUWVgj99iysTBTM/U8HHntCk4+TXw9QzgT9KFc3amMtQA==
-----END PUBLIC KEY-----`;

let trustedKey: KeyObject | null = null;

/** What is signed (the agent's UpdatePackageSignature.Message): name, version, SHA-256 and size. */
export function updateSignatureMessage(fileName: string, version: string, sha256Hex: string, sizeBytes: number): Buffer {
  return Buffer.from(['Botream agent update v1', `file: ${fileName}`, `version: ${version}`, `sha256: ${sha256Hex.toLowerCase()}`, `size: ${sizeBytes}`].join('\n'), 'utf8');
}

/** Whether `signature` (Base64, ECDSA P-256 / SHA-256, IEEE P1363) signs the installer. */
export function verifyUpdateSignature(
  signature: string | null | undefined,
  installer: { fileName: string; version: string; sha256: string; sizeBytes: number },
  publicKeyPem: string = UPDATE_SIGNING_PUBLIC_KEY,
): boolean {
  if (!signature) return false;
  const bytes = Buffer.from(signature.trim(), 'base64');
  if (bytes.length !== 64) return false;
  const key = publicKeyPem === UPDATE_SIGNING_PUBLIC_KEY ? (trustedKey ??= createPublicKey(UPDATE_SIGNING_PUBLIC_KEY)) : createPublicKey(publicKeyPem);
  return verify('sha256', updateSignatureMessage(installer.fileName, installer.version, installer.sha256, installer.sizeBytes), { key, dsaEncoding: 'ieee-p1363' }, bytes);
}
