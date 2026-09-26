import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createUserRequestSchema,
  listUsersQuerySchema,
  updateRoleRequestSchema,
  updateUserRequestSchema,
  type PaginatedUsers,
  type RoleDto,
  type UserDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { UserService } from '../services/user-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface UserRoutesOptions {
  userService: UserService;
}

/** User administration. Admin only. */
export const userRoutes: FastifyPluginAsync<UserRoutesOptions> = async (app, { userService }) => {
  app.addHook('preHandler', app.requireRole('Admin'));

  app.get('/users', async (request): Promise<PaginatedUsers> => {
    const query = parseOrThrow(listUsersQuerySchema, request.query);
    return userService.list(query);
  });

  app.get('/users/:id', async (request): Promise<UserDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return userService.getById(id);
  });

  app.post('/users', async (request, reply): Promise<UserDto> => {
    const body = parseOrThrow(createUserRequestSchema, request.body);
    const user = await userService.create(body, requireUser(request), request.ip);
    reply.status(201);
    return user;
  });

  app.put('/users/:id', async (request): Promise<UserDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateUserRequestSchema, request.body);
    return userService.update(id, body, requireUser(request), request.ip);
  });

  // Soft delete: deactivates the user and revokes their sessions.
  app.delete('/users/:id', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await userService.deactivate(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.get('/roles', async (): Promise<RoleDto[]> => userService.listRoles());

  app.put('/roles/:id', async (request): Promise<RoleDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateRoleRequestSchema, request.body);
    return userService.updateRole(id, body.description, requireUser(request), request.ip);
  });
};
