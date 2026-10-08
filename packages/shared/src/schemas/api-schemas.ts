import { z } from 'zod';
import { ROLE_NAMES } from '../constants/index.js';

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

export const roleNameSchema = z.enum(ROLE_NAMES);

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
  role: roleNameSchema,
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
  /** local: a password kept by Botream. directory: signs in with the Active Directory / LDAP password; the role comes from the groups. */
  authSource: z.enum(['local', 'directory']),
});

export type UserDto = z.infer<typeof userDtoSchema>;

const optionalName = z.string().trim().max(100).nullable().optional();

export const createUserRequestSchema = z.object({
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
  role: roleNameSchema,
  isActive: z.boolean().default(true),
});

export type CreateUserRequest = z.input<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z.object({
  email: z.email().max(255).optional(),
  password: passwordSchema.optional(),
  firstName: optionalName,
  lastName: optionalName,
  role: roleNameSchema.optional(),
  isActive: z.boolean().optional(),
});

export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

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
  name: roleNameSchema,
  description: z.string().nullable(),
  userCount: z.number().int(),
});

export type RoleDto = z.infer<typeof roleDtoSchema>;

export const roleListSchema = z.array(roleDtoSchema);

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
