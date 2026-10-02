import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createTaskRequestSchema,
  getTaskQuerySchema,
  listTasksQuerySchema,
  pullTaskRequestSchema,
  pushTaskRequestSchema,
  saveDraftRequestSchema,
  saveTaskVersionRequestSchema,
  updateTaskRequestSchema,
  type TaskDependencyDto,
  type TaskDetailDto,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { TaskService } from '../services/task-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const versionParamsSchema = idParamsSchema.extend({ versionNumber: z.coerce.number().int().positive() });

/** Task definitions can be large; allow bigger bodies than Fastify's 1 MB default. */
const SAVE_BODY_LIMIT = 10 * 1024 * 1024;

export interface TaskRoutesOptions {
  taskService: TaskService;
}

/** Task authoring. Admin and Developer only (runners get their own endpoints later). */
export const taskRoutes: FastifyPluginAsync<TaskRoutesOptions> = async (app, { taskService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer'));

  app.get('/tasks', async (request): Promise<TaskSummaryDto[]> => {
    return taskService.list(parseOrThrow(listTasksQuerySchema, request.query), requireUser(request));
  });

  app.post('/tasks', async (request, reply): Promise<TaskDetailDto> => {
    const body = parseOrThrow(createTaskRequestSchema, request.body);
    const task = await taskService.create(body, requireUser(request), request.ip);
    reply.status(201);
    return task;
  });

  app.get('/tasks/:id', async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const { workspace } = parseOrThrow(getTaskQuerySchema, request.query);
    return taskService.get(id, requireUser(request), workspace);
  });

  app.put('/tasks/:id', async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateTaskRequestSchema, request.body);
    return taskService.update(id, body, requireUser(request), request.ip);
  });

  app.delete('/tasks/:id', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await taskService.delete(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.get('/tasks/:id/versions', async (request): Promise<TaskVersionSummaryDto[]> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return taskService.listVersions(id, requireUser(request));
  });

  app.get('/tasks/:id/versions/:versionNumber', async (request): Promise<TaskVersionDto> => {
    const { id, versionNumber } = parseOrThrow(versionParamsSchema, request.params);
    return taskService.getVersion(id, versionNumber, requireUser(request));
  });

  /** Publishes the given commands directly as the next version (clients without the local workspace). */
  app.post('/tasks/:id/versions', { bodyLimit: SAVE_BODY_LIMIT }, async (request, reply): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(saveTaskVersionRequestSchema, request.body);
    const task = await taskService.saveVersion(id, body, requireUser(request), request.ip);
    reply.status(201);
    return task;
  });

  // ─── Local workspace ────────────────────────────────────────────────

  app.get('/tasks/:id/dependencies', async (request): Promise<TaskDependencyDto[]> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return taskService.dependencies(id, requireUser(request));
  });

  app.post('/tasks/:id/pull', async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(pullTaskRequestSchema, request.body ?? {});
    return taskService.pull(id, body, requireUser(request), request.ip);
  });

  app.put('/tasks/:id/draft', { bodyLimit: SAVE_BODY_LIMIT }, async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(saveDraftRequestSchema, request.body);
    return taskService.saveDraft(id, body.commands, requireUser(request));
  });

  app.post('/tasks/:id/push', async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(pushTaskRequestSchema, request.body ?? {});
    return taskService.push(id, body, requireUser(request), request.ip);
  });

  app.post('/tasks/:id/cancel-pull', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await taskService.cancelPull(id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.post('/tasks/:id/clone', async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return taskService.clone(id, requireUser(request), request.ip);
  });

  app.delete('/tasks/:id/clone', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await taskService.removeClone(id, requireUser(request));
    return reply.status(204).send();
  });

  app.post('/tasks/:id/release-lock', { preHandler: app.requireRole('Admin') }, async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return taskService.releaseLock(id, requireUser(request), request.ip);
  });
};
