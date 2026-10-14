import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { canonicalLicenseJson, LICENSE_FORMAT, licenseFileSchema, type LicenseFile } from '@task1/shared';
import { AppError } from '../utils/errors.js';

/** Reads the public key that verifies license signatures (PEM, ECDSA P-256). */
export function loadLicensePublicKey(pem: string): KeyObject {
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('The license public key must be an ECDSA P-256 key');
  }
  return key;
}

/** True when the signature (P1363, base64) matches the canonical form of the license. */
export function hasValidSignature(file: LicenseFile, publicKey: KeyObject): boolean {
  const signature = Buffer.from(file.signature, 'base64');
  if (signature.length !== 64) return false;
  return verify('sha256', Buffer.from(canonicalLicenseJson(file.license), 'utf8'), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
}

/**
 * Parses and verifies the text of a .lic file. Throws a 400 AppError that says what is wrong:
 * not JSON, not a license file, another format, a signature that does not match (changed file
 * or a license for another Botream installation), or — with `serverKey` — a license for another server.
 */
export function readLicenseFile(content: string, publicKey: KeyObject, serverKey?: string): LicenseFile {
  let json: unknown;
  try {
    json = JSON.parse(content.replace(/^\uFEFF/, ''));
  } catch {
    throw AppError.badRequest('This is not a Botream license file (it is not JSON). Choose the .lic file you received.');
  }
  if (typeof json === 'object' && json !== null && 'format' in json && json.format === 1) {
    throw AppError.badRequest(
      `This license file was made before licenses were issued for one server. Ask for a new license for this server's key${serverKey ? ` (${serverKey})` : ''}, shown under Administration \u2192 Licenses.`,
    );
  }
  if (typeof json === 'object' && json !== null && 'format' in json && json.format !== LICENSE_FORMAT) {
    throw AppError.badRequest(`This license file has format ${String(json.format)}, which this Botream version cannot read (expected ${LICENSE_FORMAT}). Update Botream or ask for a new license file.`);
  }
  const parsed = licenseFileSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue && issue.path.length > 0 ? ` (${issue.path.join('.')}: ${issue.message})` : '';
    throw AppError.badRequest(`This is not a valid Botream license file${where}.`);
  }
  if (!hasValidSignature(parsed.data, publicKey)) {
    throw AppError.badRequest('The license signature is not valid: the file was changed or it was not issued for this Botream version. Upload the original .lic file.');
  }
  if (serverKey !== undefined && parsed.data.license.serverKey !== serverKey) {
    throw AppError.badRequest(
      `This license was issued for another server (server key ${parsed.data.license.serverKey}). This server's key is ${serverKey}: ask for a license for this key.`,
    );
  }
  return parsed.data;
}
