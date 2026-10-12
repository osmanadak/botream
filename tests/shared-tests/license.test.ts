import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJsonString, canonicalLicenseJson, isCalendarDate, licenseBlocksRuns, licenseFileSchema, type LicenseData } from '@task1/shared';

interface Vector {
  signed: { file: unknown; canonical: string };
  canonicalCases: { name: string; license: LicenseData; canonical: string }[];
}
const vector = JSON.parse(readFileSync(new URL('./fixtures/license-vector.json', import.meta.url), 'utf8')) as Vector;

describe('license canonical form', () => {
  it('matches the vector shared with the C# generator', () => {
    for (const testCase of vector.canonicalCases) expect(canonicalLicenseJson(testCase.license), testCase.name).toBe(testCase.canonical);
    const file = licenseFileSchema.parse(vector.signed.file);
    expect(canonicalLicenseJson(file.license)).toBe(vector.signed.canonical);
  });

  it('escapes strings like JSON.stringify for every valid text', () => {
    for (const text of ['plain', 'quote " and \\ backslash', 'tab\tnew\nline\r', '\u0000\u0007\u001f', 'ünïcödé ⌘ 😀', '/ \u2028 \u2029']) {
      expect(canonicalJsonString(text)).toBe(JSON.stringify(text));
    }
  });

  it('keeps the member order whatever the object order, and leaves out empty notes', () => {
    const license: LicenseData = { runners: 1, botCreators: 2, administrators: 3, expiresAt: '2027-01-31', issuedAt: '2026-01-01T00:00:00Z', customer: 'C', licenseId: '0f8fad5b-d9cb-469f-a165-70867728950e', notes: '' };
    expect(canonicalLicenseJson(license)).toBe(
      '{"licenseId":"0f8fad5b-d9cb-469f-a165-70867728950e","customer":"C","issuedAt":"2026-01-01T00:00:00Z","expiresAt":"2027-01-31","administrators":3,"botCreators":2,"runners":1}',
    );
    expect(canonicalLicenseJson({ ...license, notes: 'n' })).toMatch(/"runners":1,"notes":"n"\}$/);
  });
});

describe('license file schema', () => {
  const base = (vector.signed.file as { license: LicenseData }).license;
  const file = (license: Partial<LicenseData> & Record<string, unknown>) => ({ format: 1, license: { ...base, ...license }, signature: 'AAAA' });

  it('accepts the vector and refuses what the generator never writes', () => {
    expect(licenseFileSchema.safeParse(vector.signed.file).success).toBe(true);
    expect(licenseFileSchema.safeParse({ ...file({}), format: 2 }).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ licenseId: 'ABC' })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ licenseId: base.licenseId.toUpperCase() })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ expiresAt: '2027-02-30' })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ issuedAt: '2026-10-12T12:09:11.123Z' })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ runners: -1 })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ runners: 1.5 })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ customer: '  ' })).success).toBe(false);
    expect(licenseFileSchema.safeParse(file({ customer: 'A\uD800' })).success).toBe(false);
    // Members outside the signed form would not be covered by the signature.
    expect(licenseFileSchema.safeParse(file({ seats: 10 })).success).toBe(false);
  });

  it('knows calendar dates and which statuses stop runs', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('2027-1-01')).toBe(false);
    expect(['valid', 'expiringSoon', 'trial'].map((status) => licenseBlocksRuns(status as 'valid'))).toEqual([false, false, false]);
    expect(licenseBlocksRuns('expired')).toBe(true);
    expect(licenseBlocksRuns('trialExpired')).toBe(true);
  });
});
