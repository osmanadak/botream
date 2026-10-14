import { z } from 'zod';

/*
 * Botream license files (`.lic`), made by the Botream License Generator and uploaded under
 * Administration → Licenses. A file is UTF-8 JSON:
 *
 *   { "format": 2, "license": { …LicenseData… }, "signature": "<base64>" }
 *
 * The signature is ECDSA P-256 with SHA-256, IEEE P1363 encoding (r‖s, 64 bytes), base64, over
 * the UTF-8 bytes of `canonicalLicenseJson(license)`. The generator (C#) builds the very same
 * string; tests/shared-tests/fixtures/license-vector.json holds a vector both sides check.
 *
 * A license is issued for one server: `serverKey` is the key shown on that server's Licenses page
 * (derived from its machine), and other servers refuse the file.
 */

/** The only license file format this server reads (1: before licenses named their server). */
export const LICENSE_FORMAT = 2;

/** A server key: 25 characters of Crockford base32 in five groups, e.g. 7K3QD-M2XRA-9TV4N-HB8EW-C5GJP. */
export const SERVER_KEY_PATTERN = /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){4}$/;

/**
 * A server key as typed or pasted (lowercase, spaces, without dashes, O for 0, I/L for 1) in its
 * canonical form, or null when it cannot be one.
 */
export function normalizeServerKey(value: string): string | null {
  const plain = value
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{25}$/.test(plain)) return null;
  return plain.match(/.{5}/g)!.join('-');
}

/** A license expiring within this many days is reported as `expiringSoon`. */
export const LICENSE_EXPIRY_WARNING_DAYS = 30;

/** Without a license, the server runs as a trial for this many days from its first start. */
export const LICENSE_TRIAL_DAYS = 30;

/** Largest .lic file accepted (they are well under 2 KB). */
export const LICENSE_FILE_MAX_LENGTH = 64 * 1024;

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISSUED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Lone surrogates cannot be encoded as UTF-8 identically everywhere: refused. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

const seatCount = z.number().int().min(0).max(1_000_000);
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => !LONE_SURROGATE.test(value), 'contains an invalid character');

/** True when the text is a real calendar date (YYYY-MM-DD). */
export function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** The signed part of a license file. */
export const licenseDataSchema = z.strictObject({
  /** Lowercase GUID; a new one for every file. */
  licenseId: z.string().regex(GUID_PATTERN, 'must be a lowercase GUID'),
  /** The server the license is for (its key from Administration → Licenses). */
  serverKey: z.string().regex(SERVER_KEY_PATTERN, 'must be a server key like 7K3QD-M2XRA-9TV4N-HB8EW-C5GJP'),
  customer: text(200).refine((value) => value.trim().length > 0, 'is required'),
  /** UTC, whole seconds: 2026-10-12T09:30:00Z. */
  issuedAt: z.string().regex(ISSUED_AT_PATTERN, 'must be a UTC time like 2026-10-12T09:30:00Z'),
  /** Last valid day (valid through the end of that day, UTC). */
  expiresAt: z.string().refine(isCalendarDate, 'must be a date like 2027-12-31'),
  /** Active users who may manage users (users.manage). */
  administrators: seatCount,
  /** Active users who may edit tasks (tasks.edit). */
  botCreators: seatCount,
  /** Approved agents (machines). */
  runners: seatCount,
  notes: text(2000).optional(),
});
export type LicenseData = z.infer<typeof licenseDataSchema>;

export const licenseFileSchema = z.strictObject({
  format: z.literal(LICENSE_FORMAT),
  license: licenseDataSchema,
  signature: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64').max(200),
});
export type LicenseFile = z.infer<typeof licenseFileSchema>;

/** Members of the canonical form, in this order (notes only when present and not empty). */
export const LICENSE_CANONICAL_KEYS = ['licenseId', 'serverKey', 'customer', 'issuedAt', 'expiresAt', 'administrators', 'botCreators', 'runners', 'notes'] as const;

/**
 * A JSON string literal as the canonical form writes it: `"` and `\` escaped with a backslash,
 * U+0008/0009/000A/000C/000D as \b \t \n \f \r, other characters below U+0020 as \u00xx
 * (lowercase hex), everything else (non-ASCII, `/`, U+2028…) as is.
 */
export function canonicalJsonString(value: string): string {
  let out = '"';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === '"') out += '\\"';
    else if (char === '\\') out += '\\\\';
    else if (code === 0x08) out += '\\b';
    else if (code === 0x09) out += '\\t';
    else if (code === 0x0a) out += '\\n';
    else if (code === 0x0c) out += '\\f';
    else if (code === 0x0d) out += '\\r';
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += char;
  }
  return `${out}"`;
}

/**
 * The exact text that is signed: a JSON object with the members of {@link LICENSE_CANONICAL_KEYS}
 * in that order, no whitespace, strings per {@link canonicalJsonString}, counts as plain decimal
 * integers. `notes` is left out when it is missing or empty.
 */
export function canonicalLicenseJson(license: LicenseData): string {
  const parts: string[] = [];
  for (const key of LICENSE_CANONICAL_KEYS) {
    const value = license[key];
    if (key === 'notes' && (value === undefined || value === '')) continue;
    if (typeof value === 'number') parts.push(`${canonicalJsonString(key)}:${String(value)}`);
    else parts.push(`${canonicalJsonString(key)}:${canonicalJsonString(String(value))}`);
  }
  return `{${parts.join(',')}}`;
}

// ─── API ──────────────────────────────────────────────────────────────

export const LICENSE_STATUSES = ['valid', 'expiringSoon', 'expired', 'trial', 'trialExpired', 'none'] as const;
export type LicenseStatus = (typeof LICENSE_STATUSES)[number];

/** True when runs may not start in this state. */
export function licenseBlocksRuns(status: LicenseStatus): boolean {
  return status === 'expired' || status === 'trialExpired';
}

/** GET /api/license/status — every signed-in user (no counts). */
export const licenseStatusDtoSchema = z.object({
  status: z.enum(LICENSE_STATUSES),
  /** Last valid day (YYYY-MM-DD, UTC) of the license or the trial. */
  expiresAt: z.string().nullable(),
  /** Whole days left (0 on the last day, negative once expired). */
  daysLeft: z.number().int().nullable(),
});
export type LicenseStatusDto = z.infer<typeof licenseStatusDtoSchema>;

export const licenseDtoSchema = z.object({
  id: z.number().int(),
  licenseId: z.string(),
  serverKey: z.string(),
  customer: z.string(),
  issuedAt: z.string(),
  expiresAt: z.string(),
  administrators: z.number().int(),
  botCreators: z.number().int(),
  runners: z.number().int(),
  notes: z.string().nullable(),
  uploadedAt: z.string(),
  uploadedBy: z.string().nullable(),
});
export type LicenseDto = z.infer<typeof licenseDtoSchema>;

export const licenseUsageSchema = z.object({
  /** Active users with the Manage users and roles permission. */
  administrators: z.number().int(),
  /** Active users with the Edit tasks permission. */
  botCreators: z.number().int(),
  /** Approved, active agents. */
  runners: z.number().int(),
});
export type LicenseUsage = z.infer<typeof licenseUsageSchema>;

/** GET /api/license — members of the Admin role only. */
export const licenseInfoDtoSchema = licenseStatusDtoSchema.extend({
  /** This server's key: licenses are issued for it and work only here. */
  serverKey: z.string(),
  /** The license in force (null during the trial). */
  license: licenseDtoSchema.nullable(),
  usage: licenseUsageSchema,
  /** When the trial started (null once a license is installed). */
  trialStartedAt: z.string().nullable(),
  /** Usage above what the license allows (existing users and agents keep working). */
  warnings: z.array(z.string()),
  /** Every uploaded license, newest first. */
  history: z.array(licenseDtoSchema),
});
export type LicenseInfoDto = z.infer<typeof licenseInfoDtoSchema>;

/** POST /api/license and /api/license/check: the text of the .lic file. */
export const uploadLicenseRequestSchema = z.object({
  content: z.string().min(1, 'The license file is empty').max(LICENSE_FILE_MAX_LENGTH, 'This is not a Botream license file (too large)'),
});
export type UploadLicenseRequest = z.infer<typeof uploadLicenseRequestSchema>;

/** POST /api/license/check: what the file holds, verified, without installing it. */
export const licenseCheckResultSchema = z.object({
  license: licenseDataSchema,
  /** Usage above the new license's counts. */
  warnings: z.array(z.string()),
});
export type LicenseCheckResult = z.infer<typeof licenseCheckResultSchema>;

/** POST /api/license: the installed license and the page's new state. */
export const licenseUploadResultSchema = z.object({
  info: licenseInfoDtoSchema,
  warnings: z.array(z.string()),
});
export type LicenseUploadResult = z.infer<typeof licenseUploadResultSchema>;
