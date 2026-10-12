import { z } from 'zod';
import { PERMISSIONS } from '../constants/permissions.js';

// ─── System ───────────────────────────────────────────────────────────

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  name: z.string(),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const apiErrorSchema = z.object({
  statusCode: z.number(),
  code: z.string(),
  message: z.string(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;

// ─── Users ────────────────────────────────────────────────────────────

/** A role's name: unique (ignoring case), 1–50 characters. */
export const roleNameSchema = z.string().trim().min(1, 'Enter a role name').max(50, 'A role name has at most 50 characters');

export const permissionSchema = z.enum(PERMISSIONS);

/** Minimum password rules enforced on both client and server. */
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/\d/, 'Password must contain a digit');

export const userDtoSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  email: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  /** Names of the user's roles, sorted, Admin first. */
  roles: z.array(z.string()),
  /** What the user may do: the union of their roles' permissions. */
  permissions: z.array(permissionSchema),
  /** @deprecated The first of `roles`; kept for API clients written before users had several roles. */
  role: z.string(),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  /** local: a password kept by Botream. directory: signs in with the Active Directory / LDAP password; the roles come from the groups. */
  authSource: z.enum(['local', 'directory']),
});

export type UserDto = z.infer<typeof userDtoSchema>;

const optionalName = z.string().trim().max(100).nullable().optional();

/** Role names of a user: at least one; duplicates (ignoring case) are dropped. */
export const userRolesSchema = z
  .array(roleNameSchema)
  .min(1, 'Choose at least one role')
  .max(100)
  .transform((names) => names.filter((name, index) => names.findIndex((other) => other.toLowerCase() === name.toLowerCase()) === index));

const userRoleFields = {
  roles: userRolesSchema.optional(),
  /** @deprecated One role name; use `roles`. Read as `roles: [role]` when `roles` is not given. */
  role: roleNameSchema.optional(),
};

/** `role` (older API clients) becomes `roles`. */
function withRoles<T extends { roles?: string[] | undefined; role?: string | undefined }>({ role, roles, ...rest }: T): Omit<T, 'role' | 'roles'> & { roles?: string[] } {
  const chosen = roles ?? (role !== undefined ? [role] : undefined);
  return { ...rest, ...(chosen !== undefined ? { roles: chosen } : {}) };
}

export const createUserRequestSchema = z
  .object({
    username: z
      .string()
      .trim()
      .min(3)
      .max(100)
      .regex(/^[A-Za-z0-9._-]+$/, 'Username may only contain letters, digits, ".", "_" and "-"'),
    email: z.email().max(255),
    password: passwordSchema,
    firstName: optionalName,
    lastName: optionalName,
    ...userRoleFields,
    isActive: z.boolean().default(true),
  })
  .refine((body) => body.roles !== undefined || body.role !== undefined, { message: 'Choose at least one role', path: ['roles'] })
  .transform((body) => {
    const { roles, ...rest } = withRoles(body);
    return { ...rest, roles: roles ?? [] };
  });

export type CreateUserRequest = z.input<typeof createUserRequestSchema>;
export type CreateUserInput = z.output<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z
  .object({
    email: z.email().max(255).optional(),
    password: passwordSchema.optional(),
    firstName: optionalName,
    lastName: optionalName,
    ...userRoleFields,
    isActive: z.boolean().optional(),
  })
  .transform((body) => withRoles(body));

export type UpdateUserRequest = z.input<typeof updateUserRequestSchema>;
export type UpdateUserInput = z.output<typeof updateUserRequestSchema>;

export const listUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

export type ListUsersQuery = z.input<typeof listUsersQuerySchema>;

export const paginatedUsersSchema = z.object({
  items: z.array(userDtoSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

export type PaginatedUsers = z.infer<typeof paginatedUsersSchema>;

export const roleDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  /** Every permission for the system role (Admin). */
  permissions: z.array(permissionSchema),
  /** The built-in Admin role: every permission; only its description and directory groups can change. */
  isSystem: z.boolean(),
  /** Directory (LDAP) groups whose members get this role: group names (CN) or full DNs; `*` is every directory user. */
  directoryGroups: z.array(z.string()),
  /** Active users with this role. */
  userCount: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type RoleDto = z.infer<typeof roleDtoSchema>;

export const roleListSchema = z.array(roleDtoSchema);

/** GET /roles/names: every role name, for anyone signed in (e.g. the human task assignee picker). */
export const roleNameListSchema = z.array(z.string());

/** A directory group entry: a group name (CN), a full DN, or `*`. */
const directoryGroupSchema = z.string().trim().min(1).max(500);

/** Body of POST /roles and PUT /roles/:id. For the system role only description and directoryGroups apply. */
export const saveRoleRequestSchema = z.object({
  name: roleNameSchema,
  description: z.string().trim().max(255).nullable().optional(),
  permissions: z
    .array(permissionSchema)
    .max(PERMISSIONS.length * 2)
    .default([])
    .transform((permissions) => [...new Set(permissions)]),
  directoryGroups: z
    .array(directoryGroupSchema)
    .max(100)
    .default([])
    .transform((groups) => groups.filter((group, index) => groups.findIndex((other) => other.toLowerCase() === group.toLowerCase()) === index)),
});

export type SaveRoleRequest = z.input<typeof saveRoleRequestSchema>;
export type SaveRoleInput = z.output<typeof saveRoleRequestSchema>;

/** PUT /roles/:id: like POST, but every field may be left out (kept as it is). */
export const updateRoleRequestSchema = z.object({
  name: roleNameSchema.optional(),
  description: z.string().trim().max(255).nullable().optional(),
  permissions: z
    .array(permissionSchema)
    .max(PERMISSIONS.length * 2)
    .transform((permissions) => [...new Set(permissions)])
    .optional(),
  directoryGroups: z
    .array(directoryGroupSchema)
    .max(100)
    .transform((groups) => groups.filter((group, index) => groups.findIndex((other) => other.toLowerCase() === group.toLowerCase()) === index))
    .optional(),
});

export type UpdateRoleRequest = z.input<typeof updateRoleRequestSchema>;
export type UpdateRoleInput = z.output<typeof updateRoleRequestSchema>;

// ─── Auth ─────────────────────────────────────────────────────────────

export const loginRequestSchema = z.object({
  username: z.string().trim().min(1, 'Username is required').max(100),
  password: z.string().min(1, 'Password is required').max(128),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** Returned by login and refresh. The refresh token travels only as an httpOnly cookie. */
export const authResponseSchema = z.object({
  accessToken: z.string(),
  expiresIn: z.number().int(),
  user: userDtoSchema,
});

export type AuthResponse = z.infer<typeof authResponseSchema>;
