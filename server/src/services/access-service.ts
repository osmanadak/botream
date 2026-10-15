import { ADMIN_ROLE_NAME, PERMISSIONS, isPermission, type Permission } from '@task1/shared';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { AuthUser } from '../utils/jwt.js';

/** What decides a role's permissions. */
export interface RolePermissionSource {
  isSystem: boolean;
  permissionsJson: string;
}

/** The permissions stored on a role (unknown keys are ignored); the system role (Admin) has every permission. */
export function rolePermissions(role: RolePermissionSource): Permission[] {
  if (role.isSystem) return [...PERMISSIONS];
  try {
    const stored: unknown = JSON.parse(role.permissionsJson);
    if (!Array.isArray(stored)) return [];
    const wanted = new Set(stored.filter((value): value is string => typeof value === 'string').filter(isPermission));
    return PERMISSIONS.filter((permission) => wanted.has(permission));
  } catch {
    return [];
  }
}

/**
 * A user's effective permissions: the union of their roles' permissions, in PERMISSIONS order.
 * The single place that decides what a set of roles allows (requests, DTOs, license counts).
 */
export function permissionsOf(roles: readonly RolePermissionSource[]): Permission[] {
  const granted = new Set(roles.flatMap((role) => rolePermissions(role)));
  return PERMISSIONS.filter((permission) => granted.has(permission));
}

/** Role names as shown: the system role (Admin) first, then alphabetically. */
export function sortedRoleNames(roles: readonly { name: string; isSystem: boolean }[]): string[] {
  return [...roles]
    .sort((a, b) => Number(b.isSystem) - Number(a.isSystem) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
    .map((role) => role.name);
}

/** Whether the user has any of the permissions. */
export function can(user: Pick<AuthUser, 'permissions'>, ...permissions: Permission[]): boolean {
  return permissions.some((permission) => user.permissions.has(permission));
}

/** Whether the user has the built-in Admin role. */
export function isAdmin(user: Pick<AuthUser, 'roles'>): boolean {
  return user.roles.includes(ADMIN_ROLE_NAME);
}

/** A user as authorization sees them right now. */
export interface UserAccess extends AuthUser {
  isActive: boolean;
}

/** Prisma include for a user's roles (with what decides their permissions). */
export const USER_ROLES_INCLUDE = {
  roles: { include: { role: { select: { id: true, name: true, isSystem: true, permissionsJson: true } } } },
} as const satisfies Prisma.UserInclude;

/** How long a user's roles and permissions are reused before they are read again. */
const DEFAULT_TTL_MS = 30_000;

/**
 * Current roles and effective permissions of users, read from the database with a short cache so
 * that a changed role or user applies within seconds without signing in again (and immediately on
 * this server: user and role changes invalidate the cache).
 */
export class AccessService {
  private readonly cache = new Map<number, { access: UserAccess | null; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly ttlMs = DEFAULT_TTL_MS,
  ) {}

  /** The user's current access, or null when the user does not exist. */
  async of(userId: number): Promise<UserAccess | null> {
    const cached = this.cache.get(userId);
    if (cached && cached.expiresAt > Date.now()) return cached.access;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, isActive: true, ...USER_ROLES_INCLUDE },
    });
    const roles = user?.roles.map((link) => link.role) ?? [];
    const access: UserAccess | null = user
      ? { id: user.id, username: user.username, isActive: user.isActive, roles: sortedRoleNames(roles), permissions: new Set(permissionsOf(roles)) }
      : null;
    this.cache.set(userId, { access, expiresAt: Date.now() + this.ttlMs });
    return access;
  }

  /** Forget cached access: of one user, or of everyone (a role changed). */
  invalidate(userId?: number): void {
    if (userId === undefined) this.cache.clear();
    else this.cache.delete(userId);
  }

  /**
   * Ids of the active users who have the permission (through any of their roles). With
   * `exceptAdmins`, members of the system role (Admin) are left out (they take only an
   * Administrator license seat).
   */
  async activeUserIdsWith(permission: Permission, options: { exceptAdmins?: boolean } = {}): Promise<number[]> {
    const roles = await this.prisma.role.findMany({ select: { id: true, isSystem: true, permissionsJson: true } });
    const roleIds = roles.filter((role) => rolePermissions(role).includes(permission)).map((role) => role.id);
    if (roleIds.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        roles: { some: { roleId: { in: roleIds } } },
        ...(options.exceptAdmins ? { NOT: { roles: { some: { role: { isSystem: true } } } } } : {}),
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  /** How many active users have the permission (e.g. for licenses counted per kind of user). */
  async countActiveUsersWith(permission: Permission, options: { exceptAdmins?: boolean } = {}): Promise<number> {
    return (await this.activeUserIdsWith(permission, options)).length;
  }
}
