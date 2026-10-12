import { z } from 'zod';

/**
 * Vaults group credentials; access is granted per vault to roles or users. Read = use the
 * credentials in tasks (and see names/usernames), write = also add, change and delete them.
 * Passwords never leave the server except to an agent running a task that uses them.
 */

export const vaultAccessSchema = z.object({ canRead: z.boolean(), canWrite: z.boolean() });
export type VaultAccess = z.infer<typeof vaultAccessSchema>;

/**
 * Where a vault's secrets live: `botream` = encrypted in the Botream database; `cyberark` = in
 * CyberArk, fetched by the Botream server from the Central Credential Provider (CCP, the
 * AIMWebService REST API) each time a task needs one. Agents never talk to CyberArk.
 */
export const VAULT_TYPES = ['botream', 'cyberark'] as const;
export const vaultTypeSchema = z.enum(VAULT_TYPES);
export type VaultType = z.infer<typeof vaultTypeSchema>;

/** What the server tells about an installed certificate (never the certificate or its password). */
export const certificateInfoSchema = z.object({
  subject: z.string(),
  issuer: z.string().nullable(),
  /** ISO date; null when it could not be read. */
  expiresAt: z.string().nullable(),
});
export type CertificateInfo = z.infer<typeof certificateInfoSchema>;

/** A CyberArk vault's connection as shown to vault managers. */
export const cyberArkSettingsDtoSchema = z.object({
  ccpUrl: z.string(),
  appId: z.string(),
  verifyTls: z.boolean(),
  timeoutSeconds: z.number().int(),
  connectionTimeout: z.number().int().nullable(),
  clientCertificate: certificateInfoSchema.nullable(),
  caCertificate: certificateInfoSchema.nullable(),
});
export type CyberArkSettingsDto = z.infer<typeof cyberArkSettingsDtoSchema>;

export const vaultDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  type: vaultTypeSchema,
  /** The CyberArk connection, for vault managers only (null otherwise and for Botream vaults). */
  cyberArk: cyberArkSettingsDtoSchema.nullable(),
  credentialCount: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** What the requesting user may do. */
  access: vaultAccessSchema,
});
export type VaultDto = z.infer<typeof vaultDtoSchema>;
export const vaultListSchema = z.array(vaultDtoSchema);

const vaultName = z.string().trim().min(1, 'Name is required').max(100);
const description = z.string().trim().max(500);

/** The CCP base address (https only: the answer carries the password). */
const ccpUrl = z
  .string()
  .trim()
  .min(1, 'Enter the address of the Central Credential Provider')
  .max(500)
  .regex(/^https:\/\/[^\s/?#]+[^\s?#]*$/i, 'Enter an https:// address, e.g. https://ccp.company.local');

/**
 * A CyberArk vault's connection. The client certificate (PFX, base64, with its password) and the
 * CA certificate (PEM) are write-only: omitted keeps the stored one, null removes it.
 */
export const cyberArkSettingsInputSchema = z.object({
  ccpUrl,
  appId: z.string().trim().min(1, 'Enter the Application ID').max(200),
  verifyTls: z.boolean().default(true),
  timeoutSeconds: z.number().int().min(1).max(300).default(30),
  /** CCP's ConnectionTimeout parameter: seconds the provider waits for the CyberArk Vault. */
  connectionTimeout: z.number().int().min(1).max(600).nullable().optional(),
  clientCertificate: z
    .object({ pfxBase64: z.string().min(1).max(400_000), password: z.string().max(500) })
    .nullable()
    .optional(),
  caCertificate: z
    .string()
    .trim()
    .max(200_000)
    .regex(/-----BEGIN CERTIFICATE-----/, 'Paste the CA certificate in PEM format (-----BEGIN CERTIFICATE-----)')
    .nullable()
    .optional(),
});
export type CyberArkSettingsInput = z.input<typeof cyberArkSettingsInputSchema>;

export const createVaultRequestSchema = z
  .object({
    name: vaultName,
    description: description.nullable().optional(),
    type: vaultTypeSchema.default('botream'),
    cyberArk: cyberArkSettingsInputSchema.optional(),
  })
  .refine((vault) => vault.type !== 'cyberark' || vault.cyberArk !== undefined, { message: 'A CyberArk vault needs its connection settings', path: ['cyberArk'] })
  .refine((vault) => vault.type === 'cyberark' || vault.cyberArk === undefined, { message: 'Only CyberArk vaults have connection settings', path: ['cyberArk'] });
export type CreateVaultRequest = z.input<typeof createVaultRequestSchema>;

/** The type can change only while the vault has no credentials. */
export const updateVaultRequestSchema = z.object({
  name: vaultName.optional(),
  description: description.nullable().optional(),
  type: vaultTypeSchema.optional(),
  cyberArk: cyberArkSettingsInputSchema.optional(),
});
export type UpdateVaultRequest = z.input<typeof updateVaultRequestSchema>;

export const vaultPermissionDtoSchema = z.object({
  id: z.number().int(),
  roleId: z.number().int().nullable(),
  roleName: z.string().nullable(),
  userId: z.number().int().nullable(),
  username: z.string().nullable(),
  canRead: z.boolean(),
  canWrite: z.boolean(),
});
export type VaultPermissionDto = z.infer<typeof vaultPermissionDtoSchema>;
export const vaultPermissionListSchema = z.array(vaultPermissionDtoSchema);

export const vaultPermissionInputSchema = z
  .object({
    roleId: z.number().int().positive().nullable().optional(),
    userId: z.number().int().positive().nullable().optional(),
    canRead: z.boolean(),
    canWrite: z.boolean(),
  })
  .refine((grant) => (grant.roleId ? 1 : 0) + (grant.userId ? 1 : 0) === 1, 'Grant access to either a role or a user')
  .refine((grant) => grant.canRead || grant.canWrite, 'A grant needs read or write access')
  // Changing credentials includes using them.
  .transform((grant) => ({ ...grant, canRead: grant.canRead || grant.canWrite }));

export const replaceVaultPermissionsRequestSchema = z.object({
  permissions: z.array(vaultPermissionInputSchema).max(200),
});
export type ReplaceVaultPermissionsRequest = z.input<typeof replaceVaultPermissionsRequestSchema>;

/**
 * Where CCP finds a CyberArk account: Safe + Object (+ Folder, default Root), or a free CCP query
 * such as `Safe=RPA;UserName=svc_rpa` (then Safe/Folder/Object are not used).
 */
export const cyberArkLookupDtoSchema = z.object({
  safe: z.string().nullable(),
  folder: z.string().nullable(),
  object: z.string().nullable(),
  query: z.string().nullable(),
});
export type CyberArkLookup = z.infer<typeof cyberArkLookupDtoSchema>;

const lookupPart = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));

export const cyberArkLookupSchema = z
  .object({ safe: lookupPart(100), folder: lookupPart(255), object: lookupPart(255), query: lookupPart(1000) })
  .refine((lookup) => lookup.query !== null || (lookup.safe !== null && lookup.object !== null), 'Enter the safe and the object, or a query');
export type CyberArkLookupInput = z.input<typeof cyberArkLookupSchema>;

export const credentialDtoSchema = z.object({
  id: z.number().int(),
  vaultId: z.number().int(),
  name: z.string(),
  /** A fixed username; for CyberArk credentials null means CCP's UserName. */
  username: z.string().nullable(),
  /** Where CyberArk finds the account (CyberArk vaults only). */
  cyberArk: cyberArkLookupDtoSchema.nullable(),
  description: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CredentialDto = z.infer<typeof credentialDtoSchema>;
export const credentialListSchema = z.array(credentialDtoSchema);

const credentialName = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(100)
  .regex(/^[^"`]+$/, 'Quotes and backticks are not allowed (the name is written in the DSL)');
const password = z.string().min(1, 'Password is required').max(500);

/** A Botream vault's credential has a password; a CyberArk vault's credential has a lookup instead. */
export const createCredentialRequestSchema = z
  .object({
    name: credentialName,
    username: z.string().trim().max(255).nullable().optional(),
    password: password.optional(),
    cyberArk: cyberArkLookupSchema.optional(),
    description: description.nullable().optional(),
  })
  .refine((credential) => credential.password !== undefined || credential.cyberArk !== undefined, { message: 'Password is required', path: ['password'] })
  .refine((credential) => credential.password === undefined || credential.cyberArk === undefined, { message: 'A credential has either a password or a CyberArk lookup', path: ['cyberArk'] });
export type CreateCredentialRequest = z.input<typeof createCredentialRequestSchema>;

/** Omitting the password (or the lookup) keeps the stored one. */
export const updateCredentialRequestSchema = z.object({
  name: credentialName.optional(),
  username: z.string().trim().max(255).nullable().optional(),
  password: password.optional(),
  cyberArk: cyberArkLookupSchema.optional(),
  description: description.nullable().optional(),
});
export type UpdateCredentialRequest = z.input<typeof updateCredentialRequestSchema>;

// ─── CyberArk tests ───────────────────────────────────────────────────

/**
 * Tries a CyberArk connection with a test lookup. With `vaultId`, certificates left out of
 * `cyberArk` are the vault's stored ones (so a saved vault can be tested without uploading again).
 */
export const testCyberArkConnectionRequestSchema = z.object({
  vaultId: z.number().int().positive().nullable().optional(),
  cyberArk: cyberArkSettingsInputSchema,
  lookup: cyberArkLookupSchema,
});
export type TestCyberArkConnectionRequest = z.input<typeof testCyberArkConnectionRequestSchema>;

/** Tries a credential's lookup in its CyberArk vault (the form's current values). */
export const testCyberArkCredentialRequestSchema = z.object({
  username: z.string().trim().max(255).nullable().optional(),
  lookup: cyberArkLookupSchema,
});
export type TestCyberArkCredentialRequest = z.input<typeof testCyberArkCredentialRequestSchema>;

/**
 * Why a CyberArk retrieval failed: `notFound` (no such account), `ambiguous` (the query matched
 * several), `application` (Application ID unknown or not allowed), `authentication` (the
 * provider refused this server: allowed machines, client certificate), `certificate` (the client
 * certificate was refused or cannot be used), `tls` (the CCP's certificate is not trusted),
 * `timeout`, `unreachable`, `response` (not a CCP answer), `other`.
 */
export const CYBERARK_ERROR_KINDS = ['notFound', 'ambiguous', 'application', 'authentication', 'certificate', 'tls', 'timeout', 'unreachable', 'response', 'other'] as const;
export const cyberArkErrorKindSchema = z.enum(CYBERARK_ERROR_KINDS);
export type CyberArkErrorKind = z.infer<typeof cyberArkErrorKindSchema>;

/** The outcome of a test: the username on success, never the password. */
export const cyberArkTestResultSchema = z.object({
  ok: z.boolean(),
  username: z.string().nullable(),
  durationMs: z.number().int(),
  errorKind: cyberArkErrorKindSchema.nullable(),
  /** CyberArk's error code (e.g. APPAP004E), when it sent one. */
  errorCode: z.string().nullable(),
  message: z.string().nullable(),
});
export type CyberArkTestResult = z.infer<typeof cyberArkTestResultSchema>;

// ─── Agent protocol ───────────────────────────────────────────────────

/** Agent → server (with ack): the secret of a credential used by a running execution. */
export const CREDENTIAL_EVENTS = { get: 'credential:get' } as const;

export const credentialRequestPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  vault: z.string().min(1).max(100),
  credential: z.string().min(1).max(100),
});
export type CredentialRequestPayload = z.infer<typeof credentialRequestPayloadSchema>;
