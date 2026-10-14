import { createPrivateKey, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { canonicalLicenseJson, type LicenseData } from '../../packages/shared/src/schemas/license-schemas';

/** Private key of the throwaway key pair the browser-test API trusts for license files (see start-api.ts). */
export const LICENSE_TEST_KEY_FILE = path.join(os.tmpdir(), 'botream-e2e-license-key.pem');

/** The server key of the browser-test API (licenses are issued for it). */
export const E2E_SERVER_KEY = 'E2E00-TEST0-SERVR-KEY00-00001';

/** A license file signed with the test key, as the License Generator would write it. */
export function signedLicense(overrides: Partial<LicenseData> = {}): { text: string; license: LicenseData } {
  const license: LicenseData = {
    licenseId: randomUUID(),
    serverKey: E2E_SERVER_KEY,
    customer: 'E2E Robotics',
    issuedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
    expiresAt: `${new Date().getUTCFullYear() + 1}-12-31`,
    administrators: 5,
    botCreators: 5,
    runners: 5,
    ...overrides,
  };
  const key = createPrivateKey(readFileSync(LICENSE_TEST_KEY_FILE, 'utf8'));
  const signature = sign('sha256', Buffer.from(canonicalLicenseJson(license), 'utf8'), { key, dsaEncoding: 'ieee-p1363' }).toString('base64');
  return { text: JSON.stringify({ format: 2, license, signature }, null, 2), license };
}
