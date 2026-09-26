import { z } from 'zod';

/**
 * Vaults group credentials; access is granted per vault to roles or users. Read = use the
 * credentials in tasks (and see names/usernames), write = also add, change and delete them.
 * Passwords never leave the server except to an agent running a task that uses them.
 */

export const vaultAccessSchema = z.object({ canRead: z.boolean(), canWrite: z.boolean() });
export type VaultAccess = z.infer<typeof vaultAccessSchema>;

export const vaultDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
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

export const createVaultRequestSchema = z.object({
  name: vaultName,
  description: description.nullable().optional(),
});
export type CreateVaultRequest = z.infer<typeof createVaultRequestSchema>;

export const updateVaultRequestSchema = createVaultRequestSchema.partial();
export type UpdateVaultRequest = z.infer<typeof updateVaultRequestSchema>;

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

export const credentialDtoSchema = z.object({
  id: z.number().int(),
  vaultId: z.number().int(),
  name: z.string(),
  username: z.string().nullable(),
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

export const createCredentialRequestSchema = z.object({
  name: credentialName,
  username: z.string().trim().max(255).nullable().optional(),
  password,
  description: description.nullable().optional(),
});
export type CreateCredentialRequest = z.infer<typeof createCredentialRequestSchema>;

/** Omitting the password keeps the stored one. */
export const updateCredentialRequestSchema = z.object({
  name: credentialName.optional(),
  username: z.string().trim().max(255).nullable().optional(),
  password: password.optional(),
  description: description.nullable().optional(),
});
export type UpdateCredentialRequest = z.infer<typeof updateCredentialRequestSchema>;

// ─── Agent protocol ───────────────────────────────────────────────────

/** Agent → server (with ack): the secret of a credential used by a running execution. */
export const CREDENTIAL_EVENTS = { get: 'credential:get' } as const;

export const credentialRequestPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  vault: z.string().min(1).max(100),
  credential: z.string().min(1).max(100),
});
export type CredentialRequestPayload = z.infer<typeof credentialRequestPayloadSchema>;
