import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createUserRequestSchema,
  listUsersQuerySchema,
  saveRoleRequestSchema,
  updateRoleRequestSchema,
  updateUserRequestSchema,
  type PaginatedUsers,
  type RoleDto,
  type UserDto,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { UserService } from '../services/user-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface UserRoutesOptions {
  userService: UserService;
}

/** Users and roles: the users.manage permission (role names: anyone signed in). */
export const userRoutes: FastifyPluginAsync<UserRoutesOptions> = async (app, { userService }) => {
  const manage = { preHandler: app.requirePermission('users.manage') };

  app.get('/users', manage, async (request): Promise<PaginatedUsers> => {
    const query = parseOrThrow(listUsersQuerySchema, request.query);
    return userService.list(query);
  });

  app.get('/users/:id', manage, async (request): Promise<UserDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return userService.getById(id);
  });

  app.post('/users', manage, async (request, reply): Promise<UserDto> => {
    const body = parseOrThrow(createUserRequestSchema, request.body);
    const user = await userService.create(body, requireUser(request), request.ip);
    reply.status(201);
    return user;
  });

  app.put('/users/:id', manage, async (request): Promise<UserDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateUserRequestSchema, request.body);
    return userService.update(id, body, requireUser(request), request.ip);
  });

  // Soft delete: deactivates the user and revokes their sessions.
  app.delete('/users/:id', manage, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await userService.deactivate(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  /** Every role name, for anyone signed in (e.g. the human task assignee picker). */
  app.get('/roles/names', async (request): Promise<string[]> => {
    requireUser(request);
    return userService.listRoleNames();
  });

  app.get('/roles', manage, async (): Promise<RoleDto[]> => userService.listRoles());

  app.get('/roles/:id', manage, async (request): Promise<RoleDto> => userService.getRole(parseOrThrow(idParamsSchema, request.params).id));

  app.post('/roles', manage, async (request, reply): Promise<RoleDto> => {
    const role = await userService.createRole(parseOrThrow(saveRoleRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return role;
  });

  app.put('/roles/:id', manage, async (request): Promise<RoleDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return userService.updateRole(id, parseOrThrow(updateRoleRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/roles/:id', manage, async (request, reply) => {
    await userService.deleteRole(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
    return reply.status(204).send();
  });
};
