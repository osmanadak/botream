import type {
  CertificateInfo,
  CredentialDto,
  CredentialRequestPayload,
  CyberArkLookup,
  CyberArkSettingsDto,
  CyberArkTestResult,
  VaultAccess,
  VaultDto,
  VaultPermissionDto,
  VaultType,
  createCredentialRequestSchema,
  createVaultRequestSchema,
  cyberArkSettingsInputSchema,
  replaceVaultPermissionsRequestSchema,
  testCyberArkConnectionRequestSchema,
  testCyberArkCredentialRequestSchema,
  updateCredentialRequestSchema,
  updateVaultRequestSchema,
} from '@botream/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { SecretBox } from '../utils/secret-box.js';
import { can, type AccessService } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { CyberArkError, describeLookup, describePem, describePfx, fetchCyberArkAccount, type CyberArkConnection } from './cyberark-client.js';

type PermissionInput = z.output<typeof replaceVaultPermissionsRequestSchema>['permissions'][number];
type CreateVaultInput = z.output<typeof createVaultRequestSchema>;
type UpdateVaultInput = z.output<typeof updateVaultRequestSchema>;
type CyberArkSettingsInput = z.output<typeof cyberArkSettingsInputSchema>;
type CreateCredentialInput = z.output<typeof createCredentialRequestSchema>;
type UpdateCredentialInput = z.output<typeof updateCredentialRequestSchema>;
type TestConnectionInput = z.output<typeof testCyberArkConnectionRequestSchema>;
type TestCredentialInput = z.output<typeof testCyberArkCredentialRequestSchema>;

/** A CyberArk vault's connection as stored (encrypted as one JSON blob, certificates included). */
interface StoredCyberArkSettings {
  ccpUrl: string;
  appId: string;
  verifyTls: boolean;
  timeoutSeconds: number;
  connectionTimeout: number | null;
  clientCertificate: ({ pfxBase64: string; password: string } & CertificateInfo) | null;
  caCertificate: ({ pem: string } & CertificateInfo) | null;
}

/** The secret of one credential and who it is for (never logged, never returned by the API). */
interface Secret {
  username: string;
  password: string;
}

const FULL_ACCESS: VaultAccess = { canRead: true, canWrite: true };
const READ_ONLY: VaultAccess = { canRead: true, canWrite: false };

/** Grants that apply to a user: to them directly or to any of their roles. */
function grantsFor(user: Pick<AuthUser, 'id' | 'roles'>): Prisma.VaultPermissionWhereInput {
  return { OR: [{ userId: user.id }, ...(user.roles.length > 0 ? [{ role: { name: { in: user.roles } } }] : [])] };
}

function parseLookup(json: string | null): CyberArkLookup | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Partial<CyberArkLookup>;
    return { safe: value.safe ?? null, folder: value.folder ?? null, object: value.object ?? null, query: value.query ?? null };
  } catch {
    return null;
  }
}

function toConnection(settings: StoredCyberArkSettings): CyberArkConnection {
  return {
    ccpUrl: settings.ccpUrl,
    appId: settings.appId,
    verifyTls: settings.verifyTls,
    timeoutSeconds: settings.timeoutSeconds,
    connectionTimeout: settings.connectionTimeout,
    clientCertificate: settings.clientCertificate ? { pfxBase64: settings.clientCertificate.pfxBase64, password: settings.clientCertificate.password } : null,
    caCertificate: settings.caCertificate?.pem ?? null,
  };
}

function toSettingsDto(settings: StoredCyberArkSettings): CyberArkSettingsDto {
  const certificate = (value: CertificateInfo | null): CertificateInfo | null => (value ? { subject: value.subject, issuer: value.issuer, expiresAt: value.expiresAt } : null);
  return {
    ccpUrl: settings.ccpUrl,
    appId: settings.appId,
    verifyTls: settings.verifyTls,
    timeoutSeconds: settings.timeoutSeconds,
    connectionTimeout: settings.connectionTimeout,
    clientCertificate: certificate(settings.clientCertificate),
    caCertificate: certificate(settings.caCertificate),
  };
}

function toCredentialDto(credential: Prisma.CredentialGetPayload<{ include: { createdBy: { select: { username: true } } } }>): CredentialDto {
  return {
    id: credential.id,
    vaultId: credential.vaultId,
    name: credential.name,
    username: credential.username,
    cyberArk: parseLookup(credential.lookupJson),
    description: credential.description,
    createdBy: credential.createdBy.username,
    createdAt: credential.createdAt.toISOString(),
    updatedAt: credential.updatedAt.toISOString(),
  };
}

/**
 * Vaults, their access grants and credentials. Users with vaults.manage manage vaults, grants and
 * credentials and have full access everywhere; vaults.readAll uses every vault; everyone else uses
 * the vaults the grants of their user and roles allow. Passwords are encrypted at rest and only
 * ever decrypted for an agent running a task (audited).
 */
export class VaultService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly secrets: SecretBox,
    private readonly audit: AuditService,
    private readonly accessService?: AccessService,
  ) {}

  /**
   * vaults.manage manages everything. vaults.readAll uses every vault (their tasks need the
   * credentials); others use the vaults granted to them or one of their roles. Only vaults.manage
   * changes credentials.
   */
  async access(user: AuthUser, vaultId: number): Promise<VaultAccess> {
    if (can(user, 'vaults.manage')) return FULL_ACCESS;
    if (can(user, 'vaults.readAll')) return READ_ONLY;
    const grants = await this.prisma.vaultPermission.findMany({ where: { vaultId, ...grantsFor(user) } });
    return { canRead: grants.some((grant) => grant.canRead || grant.canWrite), canWrite: false };
  }

  async list(user: AuthUser): Promise<VaultDto[]> {
    const seesAll = can(user, 'vaults.manage', 'vaults.readAll');
    const vaults = await this.prisma.vault.findMany({
      where: seesAll ? {} : { permissions: { some: grantsFor(user) } },
      include: { createdBy: { select: { username: true } }, _count: { select: { credentials: true } } },
      orderBy: { name: 'asc' },
    });
    const manages = can(user, 'vaults.manage');
    return vaults.map((vault) => {
      const type = this.typeOf(vault);
      const settings = manages && type === 'cyberark' ? this.readSettings(vault) : null;
      return {
        id: vault.id,
        name: vault.name,
        description: vault.description,
        type,
        cyberArk: settings ? toSettingsDto(settings) : null,
        credentialCount: vault._count.credentials,
        createdBy: vault.createdBy.username,
        createdAt: vault.createdAt.toISOString(),
        updatedAt: vault.updatedAt.toISOString(),
        access: manages ? FULL_ACCESS : READ_ONLY,
      };
    });
  }

  async create(input: CreateVaultInput, actor: AuthUser, ipAddress: string): Promise<VaultDto> {
    await this.assertVaultNameFree(input.name);
    const settings = input.type === 'cyberark' && input.cyberArk ? this.mergeSettings(null, input.cyberArk) : null;
    const vault = await this.prisma.vault.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        type: input.type,
        providerSettingsEncrypted: settings ? this.secrets.encrypt(JSON.stringify(settings)) : null,
        createdById: actor.id,
      },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.vaultCreate, entityType: 'Vault', entityId: vault.id, details: { name: vault.name, type: input.type }, ipAddress });
    return this.get(vault.id, actor);
  }

  /** The type changes only while the vault has no credentials; certificates left out are kept. */
  async update(id: number, input: UpdateVaultInput, actor: AuthUser, ipAddress: string): Promise<VaultDto> {
    const vault = await this.getOrThrow(id);
    if (input.name !== undefined) await this.assertVaultNameFree(input.name, id);
    const currentType = this.typeOf(vault);
    const type = input.type ?? currentType;
    if (type !== currentType && (await this.prisma.credential.count({ where: { vaultId: id } })) > 0) {
      throw AppError.conflict('The type of a vault cannot change while it has credentials');
    }
    if (type === 'botream' && input.cyberArk !== undefined) throw AppError.badRequest('Only CyberArk vaults have connection settings');
    if (type === 'cyberark' && currentType !== 'cyberark' && input.cyberArk === undefined) throw AppError.badRequest('A CyberArk vault needs its connection settings');

    let providerSettingsEncrypted: string | null | undefined;
    if (type === 'botream' && currentType !== 'botream') providerSettingsEncrypted = null;
    if (type === 'cyberark' && input.cyberArk !== undefined) {
      const stored = currentType === 'cyberark' ? this.readSettings(vault) : null;
      providerSettingsEncrypted = this.secrets.encrypt(JSON.stringify(this.mergeSettings(stored, input.cyberArk)));
    }
    await this.prisma.vault.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(type !== currentType ? { type } : {}),
        ...(providerSettingsEncrypted !== undefined ? { providerSettingsEncrypted } : {}),
      },
    });
    // Which fields changed, never their values (the certificate and its password are secrets).
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.vaultUpdate, entityType: 'Vault', entityId: id, details: { changedFields: Object.keys(input), type }, ipAddress });
    return this.get(id, actor);
  }

  /** Deletes the vault with its credentials and grants. */
  async delete(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const vault = await this.getOrThrow(id);
    await this.prisma.vault.delete({ where: { id } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.vaultDelete, entityType: 'Vault', entityId: id, details: { name: vault.name }, ipAddress });
  }

  async listPermissions(vaultId: number): Promise<VaultPermissionDto[]> {
    await this.getOrThrow(vaultId);
    const grants = await this.prisma.vaultPermission.findMany({
      where: { vaultId },
      include: { role: { select: { name: true } }, user: { select: { username: true } } },
      orderBy: { id: 'asc' },
    });
    return grants.map((grant) => ({
      id: grant.id,
      roleId: grant.roleId,
      roleName: grant.role?.name ?? null,
      userId: grant.userId,
      username: grant.user?.username ?? null,
      canRead: grant.canRead,
      canWrite: grant.canWrite,
    }));
  }

  /** Replaces all grants of a vault (one grant per role or user). */
  async replacePermissions(vaultId: number, permissions: PermissionInput[], actor: AuthUser, ipAddress: string): Promise<VaultPermissionDto[]> {
    await this.getOrThrow(vaultId);
    const keys = permissions.map((grant) => (grant.roleId ? `role:${grant.roleId}` : `user:${grant.userId}`));
    if (new Set(keys).size !== keys.length) throw AppError.badRequest('Each role and user can be listed only once');

    await this.prisma.$transaction(async (tx) => {
      await tx.vaultPermission.deleteMany({ where: { vaultId } });
      if (permissions.length > 0) {
        await tx.vaultPermission.createMany({
          data: permissions.map((grant) => ({
            vaultId,
            roleId: grant.roleId ?? null,
            userId: grant.userId ?? null,
            canRead: grant.canRead,
            canWrite: grant.canWrite,
            grantedById: actor.id,
          })),
        });
      }
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.vaultPermissionsChange,
      entityType: 'Vault',
      entityId: vaultId,
      details: { grants: permissions.map((grant) => ({ roleId: grant.roleId ?? null, userId: grant.userId ?? null, canRead: grant.canRead, canWrite: grant.canWrite })) },
      ipAddress,
    });
    return this.listPermissions(vaultId);
  }

  // ─── Credentials ────────────────────────────────────────────────────

  async listCredentials(vaultId: number, user: AuthUser): Promise<CredentialDto[]> {
    await this.requireAccess(vaultId, user, 'read');
    const credentials = await this.prisma.credential.findMany({
      where: { vaultId },
      include: { createdBy: { select: { username: true } } },
      orderBy: { name: 'asc' },
    });
    return credentials.map(toCredentialDto);
  }

  async createCredential(vaultId: number, input: CreateCredentialInput, actor: AuthUser, ipAddress: string): Promise<CredentialDto> {
    await this.requireAccess(vaultId, actor, 'write');
    const type = this.typeOf(await this.getOrThrow(vaultId));
    this.assertCredentialFitsVault(type, input);
    await this.assertCredentialNameFree(vaultId, input.name);
    const credential = await this.prisma.credential.create({
      data: {
        vaultId,
        name: input.name,
        username: input.username ?? null,
        passwordEncrypted: type === 'botream' && input.password !== undefined ? this.secrets.encrypt(input.password) : null,
        lookupJson: type === 'cyberark' && input.cyberArk ? JSON.stringify(input.cyberArk) : null,
        description: input.description ?? null,
        createdById: actor.id,
      },
      include: { createdBy: { select: { username: true } } },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.credentialCreate,
      entityType: 'Credential',
      entityId: credential.id,
      details: { vaultId, name: credential.name },
      ipAddress,
    });
    return toCredentialDto(credential);
  }

  async updateCredential(id: number, input: UpdateCredentialInput, actor: AuthUser, ipAddress: string): Promise<CredentialDto> {
    const existing = await this.getCredentialOrThrow(id);
    await this.requireAccess(existing.vaultId, actor, 'write');
    this.assertCredentialFitsVault(this.typeOf(await this.getOrThrow(existing.vaultId)), input, true);
    if (input.name !== undefined) await this.assertCredentialNameFree(existing.vaultId, input.name, id);
    const credential = await this.prisma.credential.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.username !== undefined ? { username: input.username } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.password !== undefined ? { passwordEncrypted: this.secrets.encrypt(input.password) } : {}),
        ...(input.cyberArk !== undefined ? { lookupJson: JSON.stringify(input.cyberArk) } : {}),
      },
      include: { createdBy: { select: { username: true } } },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.credentialUpdate,
      entityType: 'Credential',
      entityId: id,
      // Which fields changed, never their values.
      details: { vaultId: existing.vaultId, name: credential.name, changedFields: Object.keys(input) },
      ipAddress,
    });
    return toCredentialDto(credential);
  }

  async deleteCredential(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const existing = await this.getCredentialOrThrow(id);
    await this.requireAccess(existing.vaultId, actor, 'write');
    await this.prisma.credential.delete({ where: { id } });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.credentialDelete,
      entityType: 'Credential',
      entityId: id,
      details: { vaultId: existing.vaultId, name: existing.name },
      ipAddress,
    });
  }

  /**
   * The secret for a command of a running execution. Only the agent running that execution may
   * ask, and only for vaults the user who started it can read. Every attempt is audited.
   */
  async resolveForExecution(agentId: number, request: CredentialRequestPayload): Promise<{ username: string; password: string }> {
    const execution = await this.prisma.execution.findUnique({
      where: { id: BigInt(request.executionId) },
      include: { triggeredBy: { select: { id: true, isActive: true } } },
    });
    const deny = async (reason: string): Promise<never> => {
      await this.audit.record({
        userId: execution?.triggeredById ?? null,
        action: AUDIT_ACTIONS.credentialAccessDenied,
        entityType: 'Credential',
        details: { executionId: request.executionId, agentId, vault: request.vault, credential: request.credential, reason },
      });
      throw AppError.forbidden(reason);
    };

    if (!execution || execution.agentId !== agentId || execution.status !== 'Running') {
      return deny('Credentials can only be read by the agent running the execution');
    }
    const vault = await this.prisma.vault.findUnique({ where: { name: request.vault } });
    if (!vault) return deny(`Vault '${request.vault}' not found`);
    const owner = execution.triggeredBy;
    if (!owner?.isActive) return deny('The user who started the execution may not use credentials');
    const access = await this.accessOf(owner.id, vault.id);
    if (!access.canRead) return deny(`The user who started the execution has no access to vault '${request.vault}'`);
    const credential = await this.prisma.credential.findUnique({ where: { vaultId_name: { vaultId: vault.id, name: request.credential } } });
    if (!credential) return deny(`Credential '${request.credential}' not found in vault '${request.vault}'`);

    return this.readSecret(vault, credential, owner.id, { executionId: request.executionId, agentId }, `Botream execution ${request.executionId}`);
  }

  /**
   * A secret an agent needs outside a run (a mail trigger's mailbox), read on behalf of the user who
   * set the trigger up: only with that user's vault access. Every attempt is audited.
   */
  async resolveForUser(userId: number, vaultName: string, credentialName: string, context: Record<string, unknown>): Promise<{ username: string; password: string }> {
    const owner = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, isActive: true } });
    const deny = async (reason: string): Promise<never> => {
      await this.audit.record({ userId, action: AUDIT_ACTIONS.credentialAccessDenied, entityType: 'Credential', details: { ...context, vault: vaultName, credential: credentialName, reason } });
      throw AppError.forbidden(reason);
    };
    if (!owner?.isActive) return deny('The user who set this up may not use credentials any more');
    const vault = await this.prisma.vault.findUnique({ where: { name: vaultName } });
    if (!vault) return deny(`Vault '${vaultName}' not found`);
    const access = await this.accessOf(owner.id, vault.id);
    if (!access.canRead) return deny(`The user who set this up has no access to vault '${vaultName}'`);
    const credential = await this.prisma.credential.findUnique({ where: { vaultId_name: { vaultId: vault.id, name: credentialName } } });
    if (!credential) return deny(`Credential '${credentialName}' not found in vault '${vaultName}'`);
    return this.readSecret(vault, credential, owner.id, context, 'Botream trigger');
  }

  // ─── CyberArk tests ─────────────────────────────────────────────────

  /**
   * Tries a CyberArk connection (the vault form's values) with a test lookup. With a vault id,
   * certificates left out are that vault's stored ones. Returns the username only, never the
   * password. Audited.
   */
  async testConnection(input: TestConnectionInput, actor: AuthUser, ipAddress: string): Promise<CyberArkTestResult> {
    let stored: StoredCyberArkSettings | null = null;
    if (input.vaultId) {
      const vault = await this.getOrThrow(input.vaultId);
      stored = this.typeOf(vault) === 'cyberark' ? this.readSettings(vault) : null;
    }
    const settings = this.mergeSettings(stored, input.cyberArk);
    const result = await this.tryLookup(settings, input.lookup, null, `Botream connection test by ${actor.username}`);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.vaultConnectionTest,
      entityType: 'Vault',
      ...(input.vaultId ? { entityId: input.vaultId } : {}),
      details: { lookup: describeLookup(input.lookup), ok: result.ok, errorKind: result.errorKind, errorCode: result.errorCode },
      ipAddress,
    });
    return result;
  }

  /** Tries a credential's lookup (the credential form's values) in its CyberArk vault. Audited. */
  async testCredential(vaultId: number, input: TestCredentialInput, actor: AuthUser, ipAddress: string): Promise<CyberArkTestResult> {
    await this.requireAccess(vaultId, actor, 'write');
    const vault = await this.getOrThrow(vaultId);
    if (this.typeOf(vault) !== 'cyberark') throw AppError.badRequest('Only credentials of a CyberArk vault can be tested');
    const result = await this.tryLookup(this.readSettings(vault), input.lookup, input.username ?? null, `Botream credential test by ${actor.username}`);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.credentialTest,
      entityType: 'Vault',
      entityId: vaultId,
      details: { vault: vault.name, lookup: describeLookup(input.lookup), ok: result.ok, errorKind: result.errorKind, errorCode: result.errorCode },
      ipAddress,
    });
    return result;
  }

  private async tryLookup(settings: StoredCyberArkSettings, lookup: CyberArkLookup, username: string | null, reason: string): Promise<CyberArkTestResult> {
    const started = Date.now();
    try {
      const account = await fetchCyberArkAccount(toConnection(settings), lookup, reason);
      // The password is dropped here: a test only proves it can be read.
      return { ok: true, username: username ?? account.username, durationMs: Date.now() - started, errorKind: null, errorCode: null, message: null };
    } catch (error) {
      if (!(error instanceof CyberArkError)) throw error;
      return { ok: false, username: null, durationMs: Date.now() - started, errorKind: error.kind, errorCode: error.code, message: error.message };
    }
  }

  // ─── Helpers ────────────────────────────────────────────────────────

  /**
   * The secret of a credential the caller is allowed to read, audited: decrypted for a Botream
   * vault, fetched from CyberArk (every time, nothing is cached) for a CyberArk vault.
   */
  private async readSecret(
    vault: { id: number; name: string; type: string; providerSettingsEncrypted: string | null },
    credential: { id: number; name: string; username: string | null; passwordEncrypted: string | null; lookupJson: string | null },
    ownerId: number,
    context: Record<string, unknown>,
    reason: string,
  ): Promise<Secret> {
    const details = { ...context, vault: vault.name, credential: credential.name };
    if (this.typeOf(vault) === 'botream') {
      if (credential.passwordEncrypted === null) throw AppError.badRequest(`Credential '${credential.name}' has no password`);
      await this.audit.record({ userId: ownerId, action: AUDIT_ACTIONS.credentialAccess, entityType: 'Credential', entityId: credential.id, details });
      return { username: credential.username ?? '', password: this.secrets.decrypt(credential.passwordEncrypted) };
    }

    const lookup = parseLookup(credential.lookupJson);
    if (!lookup) throw AppError.badRequest(`Credential '${credential.name}' has no CyberArk lookup`);
    try {
      const account = await fetchCyberArkAccount(toConnection(this.readSettings(vault)), lookup, reason);
      await this.audit.record({ userId: ownerId, action: AUDIT_ACTIONS.credentialAccess, entityType: 'Credential', entityId: credential.id, details: { ...details, provider: 'cyberark' } });
      return { username: credential.username ?? account.username ?? '', password: account.password };
    } catch (error) {
      if (!(error instanceof CyberArkError)) throw error;
      await this.audit.record({
        userId: ownerId,
        action: AUDIT_ACTIONS.credentialAccessFailed,
        entityType: 'Credential',
        entityId: credential.id,
        details: { ...details, provider: 'cyberark', errorKind: error.kind, errorCode: error.code, reason: error.message },
      });
      throw new AppError(502, 'CYBERARK_ERROR', `Credential '${credential.name}' could not be read from CyberArk: ${error.message}`);
    }
  }

  private typeOf(vault: { type: string }): VaultType {
    return vault.type === 'cyberark' ? 'cyberark' : 'botream';
  }

  private readSettings(vault: { name: string; providerSettingsEncrypted: string | null }): StoredCyberArkSettings {
    if (!vault.providerSettingsEncrypted) throw AppError.badRequest(`Vault '${vault.name}' has no CyberArk connection settings`);
    return JSON.parse(this.secrets.decrypt(vault.providerSettingsEncrypted)) as StoredCyberArkSettings;
  }

  /** New settings over the stored ones: a certificate left out is kept, null removes it. Checks certificates. */
  private mergeSettings(stored: StoredCyberArkSettings | null, input: CyberArkSettingsInput): StoredCyberArkSettings {
    const certificateError = (error: unknown): never => {
      throw AppError.badRequest(error instanceof CyberArkError ? error.message : 'The certificate cannot be read');
    };
    let clientCertificate = stored?.clientCertificate ?? null;
    if (input.clientCertificate === null) clientCertificate = null;
    else if (input.clientCertificate) {
      const { pfxBase64, password } = input.clientCertificate;
      try {
        clientCertificate = { pfxBase64, password, ...describePfx(pfxBase64, password) };
      } catch (error) {
        certificateError(error);
      }
    }
    let caCertificate = stored?.caCertificate ?? null;
    if (input.caCertificate === null) caCertificate = null;
    else if (input.caCertificate) {
      const pem = input.caCertificate;
      try {
        caCertificate = { pem, ...describePem(pem) };
      } catch (error) {
        certificateError(error);
      }
    }
    return {
      ccpUrl: input.ccpUrl,
      appId: input.appId,
      verifyTls: input.verifyTls,
      timeoutSeconds: input.timeoutSeconds,
      connectionTimeout: input.connectionTimeout ?? null,
      clientCertificate,
      caCertificate,
    };
  }

  /** A Botream credential has a password, a CyberArk one a lookup (never the other way round). */
  private assertCredentialFitsVault(type: VaultType, input: { password?: string; cyberArk?: unknown }, isUpdate = false): void {
    if (type === 'cyberark') {
      if (input.password !== undefined) throw AppError.badRequest('Credentials of a CyberArk vault have no password: CyberArk keeps it');
      if (!isUpdate && input.cyberArk === undefined) throw AppError.badRequest('Enter where CyberArk finds the account (safe and object, or a query)');
    } else {
      if (input.cyberArk !== undefined) throw AppError.badRequest('Only credentials of a CyberArk vault have a CyberArk lookup');
      if (!isUpdate && input.password === undefined) throw AppError.badRequest('Enter the password');
    }
  }

  /** Vault access of a user who is not making this request (the owner of a run or a trigger), with their current roles. */
  private async accessOf(userId: number, vaultId: number): Promise<VaultAccess> {
    const user = await this.accessService?.of(userId);
    if (!user) return { canRead: false, canWrite: false };
    return this.access(user, vaultId);
  }

  private async get(id: number, user: AuthUser): Promise<VaultDto> {
    const vault = (await this.list(user)).find((candidate) => candidate.id === id);
    if (!vault) throw AppError.notFound('Vault not found');
    return vault;
  }

  private async getOrThrow(id: number) {
    const vault = await this.prisma.vault.findUnique({ where: { id } });
    if (!vault) throw AppError.notFound('Vault not found');
    return vault;
  }

  private async getCredentialOrThrow(id: number) {
    const credential = await this.prisma.credential.findUnique({ where: { id } });
    if (!credential) throw AppError.notFound('Credential not found');
    return credential;
  }

  /** Vaults without read access look like they do not exist. */
  private async requireAccess(vaultId: number, user: AuthUser, level: 'read' | 'write'): Promise<void> {
    await this.getOrThrow(vaultId);
    const access = await this.access(user, vaultId);
    if (!access.canRead) throw AppError.notFound('Vault not found');
    if (level === 'write' && !access.canWrite) throw AppError.forbidden('You can use the credentials of this vault but not change them');
  }

  private async assertVaultNameFree(name: string, excludeId?: number): Promise<void> {
    const existing = await this.prisma.vault.findFirst({ where: { name, ...(excludeId ? { id: { not: excludeId } } : {}) } });
    if (existing) throw AppError.conflict(`A vault named '${name}' already exists`);
  }

  private async assertCredentialNameFree(vaultId: number, name: string, excludeId?: number): Promise<void> {
    const existing = await this.prisma.credential.findFirst({ where: { vaultId, name, ...(excludeId ? { id: { not: excludeId } } : {}) } });
    if (existing) throw AppError.conflict(`A credential named '${name}' already exists in this vault`);
  }
}
