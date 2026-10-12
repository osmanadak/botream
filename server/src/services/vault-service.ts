import type {
  CreateCredentialRequest,
  CreateVaultRequest,
  CredentialDto,
  CredentialRequestPayload,
  UpdateCredentialRequest,
  UpdateVaultRequest,
  VaultAccess,
  VaultDto,
  VaultPermissionDto,
  replaceVaultPermissionsRequestSchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import type { SecretBox } from '../utils/secret-box.js';
import { can, type AccessService } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

type PermissionInput = z.output<typeof replaceVaultPermissionsRequestSchema>['permissions'][number];

const FULL_ACCESS: VaultAccess = { canRead: true, canWrite: true };
const READ_ONLY: VaultAccess = { canRead: true, canWrite: false };

/** Grants that apply to a user: to them directly or to any of their roles. */
function grantsFor(user: Pick<AuthUser, 'id' | 'roles'>): Prisma.VaultPermissionWhereInput {
  return { OR: [{ userId: user.id }, ...(user.roles.length > 0 ? [{ role: { name: { in: user.roles } } }] : [])] };
}

function toCredentialDto(credential: Prisma.CredentialGetPayload<{ include: { createdBy: { select: { username: true } } } }>): CredentialDto {
  return {
    id: credential.id,
    vaultId: credential.vaultId,
    name: credential.name,
    username: credential.username,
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
    return vaults.map((vault) => ({
      id: vault.id,
      name: vault.name,
      description: vault.description,
      credentialCount: vault._count.credentials,
      createdBy: vault.createdBy.username,
      createdAt: vault.createdAt.toISOString(),
      updatedAt: vault.updatedAt.toISOString(),
      access: can(user, 'vaults.manage') ? FULL_ACCESS : READ_ONLY,
    }));
  }

  async create(input: CreateVaultRequest, actor: AuthUser, ipAddress: string): Promise<VaultDto> {
    await this.assertVaultNameFree(input.name);
    const vault = await this.prisma.vault.create({
      data: { name: input.name, description: input.description ?? null, createdById: actor.id },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.vaultCreate, entityType: 'Vault', entityId: vault.id, details: { name: vault.name }, ipAddress });
    return this.get(vault.id, actor);
  }

  async update(id: number, input: UpdateVaultRequest, actor: AuthUser, ipAddress: string): Promise<VaultDto> {
    await this.getOrThrow(id);
    if (input.name !== undefined) await this.assertVaultNameFree(input.name, id);
    await this.prisma.vault.update({
      where: { id },
      data: { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.description !== undefined ? { description: input.description } : {}) },
    });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.vaultUpdate, entityType: 'Vault', entityId: id, details: { changedFields: Object.keys(input) }, ipAddress });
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

  async createCredential(vaultId: number, input: CreateCredentialRequest, actor: AuthUser, ipAddress: string): Promise<CredentialDto> {
    await this.requireAccess(vaultId, actor, 'write');
    await this.assertCredentialNameFree(vaultId, input.name);
    const credential = await this.prisma.credential.create({
      data: {
        vaultId,
        name: input.name,
        username: input.username ?? null,
        passwordEncrypted: this.secrets.encrypt(input.password),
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

  async updateCredential(id: number, input: UpdateCredentialRequest, actor: AuthUser, ipAddress: string): Promise<CredentialDto> {
    const existing = await this.getCredentialOrThrow(id);
    await this.requireAccess(existing.vaultId, actor, 'write');
    if (input.name !== undefined) await this.assertCredentialNameFree(existing.vaultId, input.name, id);
    const credential = await this.prisma.credential.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.username !== undefined ? { username: input.username } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.password !== undefined ? { passwordEncrypted: this.secrets.encrypt(input.password) } : {}),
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

    await this.audit.record({
      userId: owner.id,
      action: AUDIT_ACTIONS.credentialAccess,
      entityType: 'Credential',
      entityId: credential.id,
      details: { executionId: request.executionId, agentId, vault: vault.name, credential: credential.name },
    });
    return { username: credential.username ?? '', password: this.secrets.decrypt(credential.passwordEncrypted) };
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
    await this.audit.record({ userId: owner.id, action: AUDIT_ACTIONS.credentialAccess, entityType: 'Credential', entityId: credential.id, details: { ...context, vault: vault.name, credential: credential.name } });
    return { username: credential.username ?? '', password: this.secrets.decrypt(credential.passwordEncrypted) };
  }

  // ─── Helpers ────────────────────────────────────────────────────────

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
