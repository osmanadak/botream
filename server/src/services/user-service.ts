import bcrypt from 'bcryptjs';
import {
  roleNameSchema,
  type PaginatedUsers,
  type RoleDto,
  type RoleName,
  type UpdateUserRequest,
  type UserDto,
  type createUserRequestSchema,
  type listUsersQuerySchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import type { AuthUser } from '../utils/jwt.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';

export const BCRYPT_ROUNDS = 12;

type CreateUserInput = z.output<typeof createUserRequestSchema>;
type ListUsersInput = z.output<typeof listUsersQuerySchema>;
type UserWithRole = Prisma.UserGetPayload<{ include: { role: true } }>;

export function toUserDto(user: UserWithRole): UserDto {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    role: roleNameSchema.parse(user.role.name),
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    authSource: user.authSource === 'directory' ? 'directory' : 'local',
  };
}

export class UserService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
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
        include: { role: true },
        orderBy: { username: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items: items.map(toUserDto), total, page: query.page, pageSize: query.pageSize };
  }

  async getById(id: number): Promise<UserDto> {
    const user = await this.prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!user) throw AppError.notFound('User not found');
    return toUserDto(user);
  }

  async listRoles(): Promise<RoleDto[]> {
    const roles = await this.prisma.role.findMany({ orderBy: { id: 'asc' }, include: { _count: { select: { users: { where: { isActive: true } } } } } });
    return roles.map((role) => ({
      id: role.id,
      name: roleNameSchema.parse(role.name),
      description: role.description,
      userCount: role._count.users,
    }));
  }

  /** Roles are built in; only their description can change. */
  async updateRole(id: number, description: string | null, actor: AuthUser, ipAddress: string): Promise<RoleDto> {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw AppError.notFound('Role not found');
    await this.prisma.role.update({ where: { id }, data: { description: description || null } });
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.roleUpdate, entityType: 'Role', entityId: id, details: { name: role.name, description }, ipAddress });
    const updated = (await this.listRoles()).find((entry) => entry.id === id);
    if (!updated) throw AppError.notFound('Role not found');
    return updated;
  }

  async create(input: CreateUserInput, actor: AuthUser, ipAddress: string): Promise<UserDto> {
    await this.assertUnique({ username: input.username, email: input.email });
    const roleId = await this.resolveRoleId(input.role);

    const user = await this.prisma.user.create({
      data: {
        username: input.username,
        email: input.email,
        passwordHash: await bcrypt.hash(input.password, BCRYPT_ROUNDS),
        firstName: input.firstName ?? null,
        lastName: input.lastName ?? null,
        roleId,
        isActive: input.isActive,
      },
      include: { role: true },
    });

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.userCreate,
      entityType: 'User',
      entityId: user.id,
      details: { username: user.username, role: input.role, isActive: user.isActive },
      ipAddress,
    });
    return toUserDto(user);
  }

  async update(id: number, input: UpdateUserRequest, actor: AuthUser, ipAddress: string): Promise<UserDto> {
    const existing = await this.prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!existing) throw AppError.notFound('User not found');

    // The directory owns these: the password, and the role through the groups (set again at every sign-in).
    if (existing.authSource === 'directory' && input.password !== undefined) throw AppError.badRequest('Directory accounts sign in with their directory password; change it in the directory');
    if (existing.authSource === 'directory' && input.role !== undefined && input.role !== existing.role.name) {
      throw AppError.badRequest("The role of a directory account follows its groups (Settings → Directory); change the person's groups instead");
    }

    const isSelf = existing.id === actor.id;
    if (isSelf && input.isActive === false) throw AppError.badRequest('You cannot deactivate your own account');
    if (isSelf && input.role && input.role !== existing.role.name) {
      throw AppError.badRequest('You cannot change your own role');
    }

    const losesAdmin =
      existing.role.name === 'Admin' &&
      existing.isActive &&
      ((input.role !== undefined && input.role !== 'Admin') || input.isActive === false);
    if (losesAdmin) await this.assertAnotherActiveAdmin(existing.id);

    if (input.email && input.email !== existing.email) await this.assertUnique({ email: input.email });

    const data: Prisma.UserUncheckedUpdateInput = {};
    if (input.email !== undefined) data.email = input.email;
    if (input.firstName !== undefined) data.firstName = input.firstName;
    if (input.lastName !== undefined) data.lastName = input.lastName;
    if (input.isActive !== undefined) data.isActive = input.isActive;
    if (input.role !== undefined) data.roleId = await this.resolveRoleId(input.role);
    if (input.password !== undefined) data.passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

    const user = await this.prisma.user.update({ where: { id }, data, include: { role: true } });

    // Credentials or access changed: force re-login everywhere.
    const mustRevokeSessions =
      input.password !== undefined || input.isActive === false || (input.role !== undefined && input.role !== existing.role.name);
    if (mustRevokeSessions) await this.revokeAllSessions(id);

    await this.audit.record({
      userId: actor.id,
      action: AUDIT_ACTIONS.userUpdate,
      entityType: 'User',
      entityId: id,
      details: {
        changedFields: Object.keys(input).filter((key) => input[key as keyof UpdateUserRequest] !== undefined),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      ipAddress,
    });
    return toUserDto(user);
  }

  /** Users are never hard-deleted (they own tasks, versions, audit history); they are deactivated. */
  async deactivate(id: number, actor: AuthUser, ipAddress: string): Promise<void> {
    if (id === actor.id) throw AppError.badRequest('You cannot deactivate your own account');
    const existing = await this.prisma.user.findUnique({ where: { id }, include: { role: true } });
    if (!existing) throw AppError.notFound('User not found');
    if (!existing.isActive) return;
    if (existing.role.name === 'Admin') await this.assertAnotherActiveAdmin(id);

    await this.prisma.user.update({ where: { id }, data: { isActive: false } });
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

  private async resolveRoleId(role: RoleName): Promise<number> {
    const found = await this.prisma.role.findUnique({ where: { name: role } });
    if (!found) throw AppError.badRequest(`Unknown role: ${role}`);
    return found.id;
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

  private async assertAnotherActiveAdmin(excludedUserId: number): Promise<void> {
    const otherAdmins = await this.prisma.user.count({
      where: { id: { not: excludedUserId }, isActive: true, role: { name: 'Admin' } },
    });
    if (otherAdmins === 0) throw AppError.conflict('At least one active Admin must remain');
  }
}
