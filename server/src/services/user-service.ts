import bcrypt from 'bcryptjs';
import {
  ADMIN_ROLE_NAME,
  type CreateUserInput,
  type PaginatedUsers,
  type Permission,
  type RoleDto,
  type SaveRoleInput,
  type UpdateRoleInput,
  type UpdateUserInput,
  type UserDto,
  type listUsersQuerySchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { isAdmin, permissionsOf, rolePermissions, sortedRoleNames, USER_ROLES_INCLUDE, type AccessService } from './access-service.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import { parseDirectoryGroups } from './directory-service.js';

export const BCRYPT_ROUNDS = 12;

type ListUsersInput = z.output<typeof listUsersQuerySchema>;
export type UserWithRoles = Prisma.UserGetPayload<{ include: typeof USER_ROLES_INCLUDE }>;

export function toUserDto(user: UserWithRoles): UserDto {
  const roles = user.roles.map((link) => link.role);
  const names = sortedRoleNames(roles);
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    roles: names,
    permissions: permissionsOf(roles),
    role: names[0] ?? '',
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    authSource: user.authSource === 'directory' ? 'directory' : 'local',
  };
}

const ROLE_SELECT = {
  id: true,
  name: true,
  description: true,
  isSystem: true,
  permissionsJson: true,
  directoryGroups: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { users: { where: { user: { isActive: true } } } } },
} as const satisfies Prisma.RoleSelect;

function toRoleDto(role: Prisma.RoleGetPayload<{ select: typeof ROLE_SELECT }>): RoleDto {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    permissions: rolePermissions(role),
    isSystem: role.isSystem,
    directoryGroups: parseDirectoryGroups(role.directoryGroups),
    userCount: role._count.users,
    createdAt: role.createdAt.toISOString(),
    updatedAt: role.updatedAt.toISOString(),
  };
}

const sameNames = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((name) => b.some((other) => other.toLowerCase() === name.toLowerCase()));

/** The license checks of user and role changes (see LicenseService). */
export interface UserSeatGuard {
  assertUserSeats(change: { userId: number | null; isActive: boolean; roleIds: readonly number[] }): Promise<void>;
  assertRoleSeats(roleId: number, permissions: readonly Permission[]): Promise<void>;
}

/** Users and roles. Every user has at least one role; at least one active user keeps the Admin role. */
export class UserService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
    private readonly access: AccessService,
    /** Refuses changes that need more Administrator or Bot Creator seats than the license has. */
    private readonly license?: UserSeatGuard,
  ) {}

  async list(query: ListUsersInput): Promise<PaginatedUsers> {
    const where: Prisma.UserWhereInput = query.search
      ? {
          OR: [
            { username: { contains: query.search } },
            { email: { contains: query.search } },
            { firstName: { contains: query.search } },
            { lastName: { contains: query.search } },
          ],
        }
      : {};
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: USER_ROLES_INCLUDE,
        orderBy: { username: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: items.map(toUserDto), total, page: query.page, pageSize: query.pageSize };
  }

  async getById(id: number): Promise<UserDto> {
    const user = await this.prisma.user.findUnique({ where: { id }, include: USER_ROLES_INCLUDE });
    if (!user) throw AppError.notFound('User not found');
    return toUserDto(user);
  }

  // ─── Roles ──────────────────────────────────────────────────────────

  /** Every role: the system role (Admin) first, then by name. */
  async listRoles(): Promise<RoleDto[]> {
    const roles = await this.prisma.role.findMany({ select: ROLE_SELECT });
    const order = sortedRoleNames(roles);
    return roles.map(toRoleDto).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  }

  /** Role names only (anyone signed in may read them, e.g. to assign a human task). */
  async listRoleNames(): Promise<string[]> {
    return sortedRoleNames(await this.prisma.role.findMany({ select: { name: true, isSystem: true } }));
  }

  async getRole(id: number): Promise<RoleDto> {
    const role = await this.prisma.role.findUnique({ where: { id }, select: ROLE_SELECT });
    if (!role) throw AppError.notFound('Role not found');
    return toRoleDto(role);
  }

  async createRole(input: SaveRoleInput, actor: AuthUser, ipAddress: string): Promise<RoleDto> {
    await this.assertRoleNameFree(input.name);
    const role = await this.prisma.role.create({
      data: {
        name: input.name,
        description: input.description || null,
        permissionsJson: JSON.stringify(input.permissions),
        directoryGroups: input.directoryGroups.length > 0 ? JSON.stringify(input.directoryGroups) : null,
      },
    });
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.roleCreate,
      entityType: 'Role',
      entityId: role.id,
      details: { name: role.name, permissions: input.permissions, directoryGroups: input.directoryGroups },
      ipAddress,
    });
    return this.getRole(role.id);
  }

  /** The system role (Admin) keeps its name and every permission; its description and directory groups may change. */
  async updateRole(id: number, input: UpdateRoleInput, actor: AuthUser, ipAddress: string): Promise<RoleDto> {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw AppError.notFound('Role not found');
    if (role.isSystem) this.assertAdminActor(actor, `change the ${role.name} role`);
    const renamed = input.name !== undefined && input.name !== role.name;
    if (role.isSystem && renamed) throw AppError.badRequest(`The ${role.name} role cannot be renamed`);
    if (renamed) await this.assertRoleNameFree(input.name!, id);

    const data: Prisma.RoleUpdateInput = {};
    if (renamed) data.name = input.name!;
    if (input.description !== undefined) data.description = input.description || null;
    // The system role always has every permission: what is sent for it is ignored.
    if (input.permissions !== undefined && !role.isSystem) data.permissionsJson = JSON.stringify(input.permissions);
    if (input.permissions !== undefined && !role.isSystem) await this.license?.assertRoleSeats(id, input.permissions);
    if (input.directoryGroups !== undefined) data.directoryGroups = input.directoryGroups.length > 0 ? JSON.stringify(input.directoryGroups) : null;
    await this.prisma.role.update({ where: { id }, data });
    this.access.invalidate();

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.roleUpdate,
      entityType: 'Role',
      entityId: id,
      details: {
        name: renamed ? input.name : role.name,
        ...(renamed ? { previousName: role.name } : {}),
        changedFields: Object.keys(data),
        ...(data.permissionsJson !== undefined ? { permissions: input.permissions, previousPermissions: rolePermissions(role) } : {}),
        ...(input.directoryGroups !== undefined ? { directoryGroups: input.directoryGroups } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
      ipAddress,
    });
    return this.getRole(id);
  }

  /** Refused for the system role and for a role that users still have; its vault grants go with it. */
  async deleteRole(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    const role = await this.prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role) throw AppError.notFound('Role not found');
    if (role.isSystem) throw AppError.conflict(`The ${role.name} role cannot be deleted`);
    const users = role._count.users;
    if (users > 0) {
      throw AppError.conflict(`${users} ${users === 1 ? 'user has' : 'users have'} the ${role.name} role; remove it from them before deleting it`);
    }
    await this.prisma.$transaction([
      this.prisma.vaultPermission.deleteMany({ where: { roleId: id } }),
      this.prisma.taskPermission.deleteMany({ where: { roleId: id } }),
      this.prisma.role.delete({ where: { id } }),
    ]);
    this.access.invalidate();
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.roleDelete, entityType: 'Role', entityId: id, details: { name: role.name }, ipAddress });
  }

  // ─── Users ──────────────────────────────────────────────────────────

  async create(input: CreateUserInput, actor: AuthUser, ipAddress: string): Promise<UserDto> {
    await this.assertUnique({ username: input.username, email: input.email });
    const roles = await this.resolveRoles(input.roles);
    if (roles.some((role) => role.isSystem)) this.assertAdminActor(actor, `give the ${ADMIN_ROLE_NAME} role`);
    await this.license?.assertUserSeats({ userId: null, isActive: input.isActive, roleIds: roles.map((role) => role.id) });

    const user = await this.prisma.user.create({
      data: {
        username: input.username,
        email: input.email,
        passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        isActive: input.isActive,
        roles: { create: roles.map((role) => ({ roleId: role.id })) },
      },
      include: USER_ROLES_INCLUDE,
    });

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.userCreate,
      entityType: 'User',
      entityId: user.id,
      details: { username: user.username, roles: sortedRoleNames(roles), isActive: user.isActive },
      ipAddress,
    });
    return toUserDto(user);
  }

  async update(id: number, input: UpdateUserInput, actor: AuthUser, ipAddress: string): Promise<UserDto> {
    const existing = await this.prisma.user.findUnique({ where: { id }, include: USER_ROLES_INCLUDE });
    if (!existing) throw AppError.notFound('User not found');
    const currentRoles = existing.roles.map((link) => link.role);
    const currentNames = sortedRoleNames(currentRoles);
    const rolesChange = input.roles !== undefined && !sameNames(input.roles, currentNames);

    // The directory owns these: the password, and the roles through the groups (set again at every sign-in).
    if (existing.authSource === 'directory' && input.password !== undefined) throw AppError.badRequest('Directory accounts sign in with their directory password; change it in the directory');
    if (existing.authSource === 'directory' && rolesChange) {
      throw AppError.badRequest("The roles of a directory account follow its groups (each role's directory groups); change the person's groups instead");
    }

    const newRoles = rolesChange ? await this.resolveRoles(input.roles!) : currentRoles;
    const hadAdmin = currentRoles.some((role) => role.isSystem);
    const keepsAdmin = newRoles.some((role) => role.isSystem);
    if (hadAdmin) this.assertAdminActor(actor, `change ${ADMIN_ROLE_NAME} accounts`);
    if (keepsAdmin && !hadAdmin) this.assertAdminActor(actor, `give the ${ADMIN_ROLE_NAME} role`);

    const isSelf = existing.id === actor.id;
    if (isSelf && input.isActive === false) throw AppError.badRequest('You cannot deactivate your own account');
    if (isSelf && hadAdmin && !keepsAdmin) throw AppError.badRequest(`You cannot remove the ${ADMIN_ROLE_NAME} role from yourself`);

    const losesAdmin = hadAdmin && existing.isActive && (!keepsAdmin || input.isActive === false);
    if (losesAdmin) await this.assertAnotherActiveAdmin(existing.id);

    if (input.email && input.email !== existing.email) await this.assertUnique({ email: input.email });
    if (rolesChange || (input.isActive === true && !existing.isActive)) {
      await this.license?.assertUserSeats({ userId: id, isActive: input.isActive ?? existing.isActive, roleIds: newRoles.map((role) => role.id) });
    }

    const data: Prisma.UserUncheckedUpdateInput = {};
    if (input.email !== undefined) data.email = input.email;
    if (input.firstName !== undefined) data.firstName = input.firstName;
    if (input.lastName !== undefined) data.lastName = input.lastName;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.password !== undefined) data.passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

    const user = await this.prisma.$transaction(async (tx) => {
      if (rolesChange) {
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: newRoles.map((role) => ({ userId: id, roleId: role.id })) });
      }
      return tx.user.update({ where: { id }, data, include: USER_ROLES_INCLUDE });
    });
    // Roles and permissions are read live: the change applies to the next request.
    this.access.invalidate(id);

    // Credentials changed or the account was turned off: force re-login everywhere.
    if (input.password !== undefined || input.isActive === false) await this.revokeAllSessions(id);

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.userUpdate,
      entityType: 'User',
      entityId: id,
      details: {
        changedFields: Object.keys(input).filter((key) => input[key as keyof UpdateUserInput] !== undefined),
        ...(rolesChange ? { roles: sortedRoleNames(newRoles), previousRoles: currentNames } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      ipAddress,
    });
    return toUserDto(user);
  }

  /** Users are never hard-deleted (they own tasks, versions, audit history); they are deactivated. */
  async deactivate(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    if (id === actor.id) throw AppError.badRequest('You cannot deactivate your own account');
    const existing = await this.prisma.user.findUnique({ where: { id }, include: USER_ROLES_INCLUDE });
    if (!existing) throw AppError.notFound('User not found');
    if (!existing.isActive) return;
    if (existing.roles.some((link) => link.role.isSystem)) {
      this.assertAdminActor(actor, `deactivate ${ADMIN_ROLE_NAME} accounts`);
      await this.assertAnotherActiveAdmin(id);
    }

    await this.prisma.user.update({ where: { id }, data: { isActive: false } });
    this.access.invalidate(id);
    await this.revokeAllSessions(id);
    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.userDeactivate,
      entityType: 'User',
      entityId: id,
      details: { username: existing.username },
      ipAddress,
    });
  }

  private async revokeAllSessions(userId: number): Promise<void> {
    await this.prisma.userSession.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true },
    });
  }

  /** The roles of the names (ignoring case); 400 for a name no role has. */
  private async resolveRoles(names: readonly string[]): Promise<{ id: number; name: string; isSystem: boolean; permissionsJson: string }[]> {
    if (names.length === 0) throw AppError.badRequest('Choose at least one role');
    const roles = await this.prisma.role.findMany({ select: { id: true, name: true, isSystem: true, permissionsJson: true } });
    return names.map((name) => {
      const found = roles.find((role) => role.name.toLowerCase() === name.toLowerCase());
      if (!found) throw AppError.badRequest(`Unknown role: ${name}`);
      return found;
    });
  }

  private async assertRoleNameFree(name: string, excludeId?: number): Promise<void> {
    const roles = await this.prisma.role.findMany({ select: { id: true, name: true } });
    if (roles.some((role) => role.id !== excludeId && role.name.toLowerCase() === name.toLowerCase())) {
      throw AppError.conflict(`A role named '${name}' already exists`);
    }
  }

  private async assertUnique(fields: { username?: string; email?: string }): Promise<void> {
    if (fields.username) {
      const taken = await this.prisma.user.findUnique({ where: { username: fields.username } });
      if (taken) throw AppError.conflict('Username is already taken');
    }
    if (fields.email) {
      const taken = await this.prisma.user.findUnique({ where: { email: fields.email } });
      if (taken) throw AppError.conflict('Email is already in use');
    }
  }

  /**
   * Admin accounts and the Admin role are for Admins: Manage users alone must not lead to Admin
   * (by granting the role, resetting an Admin's password or adding directory groups to the role).
   */
  private assertAdminActor(actor: AuthUser, what: string): void {
    if (!isAdmin(actor)) throw AppError.forbidden(`Only members of the ${ADMIN_ROLE_NAME} role can ${what}`);
  }

  private async assertAnotherActiveAdmin(excludedUserId: number): Promise<void> {
    const otherAdmins = await this.prisma.user.count({
      where: { id: { not: excludedUserId }, isActive: true, roles: { some: { role: { isSystem: true } } } },
    });
    if (otherAdmins === 0) throw AppError.conflict(`At least one active user must keep the ${ADMIN_ROLE_NAME} role`);
  }
}
