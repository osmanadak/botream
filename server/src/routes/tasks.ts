import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createTaskRequestSchema,
  exportTasksQuerySchema,
  getTaskQuerySchema,
  importTasksQuerySchema,
  listTasksQuerySchema,
  pullTaskRequestSchema,
  pushTaskRequestSchema,
  saveDraftRequestSchema,
  saveTaskVersionRequestSchema,
  updateTaskRequestSchema,
  type TaskDependencyDto,
  type TaskDetailDto,
  type TaskImportResult,
  type TaskSummaryDto,
  type TaskVersionDto,
  type TaskVersionSummaryDto,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { TaskPackageService } from '../services/task-package-service.js';
import type { TaskService } from '../services/task-service.js';
import { AppError, parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const versionParamsSchema = idParamsSchema.extend({ versionNumber: z.coerce.number().int().positive() });

/** Task definitions can be large; allow bigger bodies than Fastify's 1 MB default. */
const SAVE_BODY_LIMIT = 10 * 1024 * 1024;

/** Task packages (ZIP) to import. */
const PACKAGE_BODY_LIMIT = 100 * 1024 * 1024;

export interface TaskRoutesOptions {
  taskService: TaskService;
  taskPackageService: TaskPackageService;
}

/** Task authoring: the tasks.edit permission. */
export const taskRoutes: FastifyPluginAsync<TaskRoutesOptions> = async (app, { taskService, taskPackageService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.edit'));
  // Task packages are posted as the ZIP itself.
  app.addContentTypeParser(['application/zip', 'application/octet-stream'], { parseAs: 'buffer', bodyLimit: PACKAGE_BODY_LIMIT }, (_request, body, done) => done(null, body));

  app.get('/tasks', async (request): Promise<TaskSummaryDto[]> => {
    return taskService.list(parseOrThrow(listTasksQuerySchema, request.query), requireUser(request));
  });

  app.post('/tasks', async (request, reply): Promise<TaskDetailDto> => {
    const body = parseOrThrow(createTaskRequestSchema, request.body);
    const task = await taskService.create(body, requireUser(request), request.ip);
    reply.status(201);
    return task;
  });

  // ─── Export / import ────────────────────────────────────────────────

  /** A task package (ZIP of DSL text) of the given tasks and folders, with the tasks they call. */
  app.get('/tasks/export', async (request, reply) => {
    const query = parseOrThrow(exportTasksQuerySchema, request.query);
    const { fileName, bytes } = await taskPackageService.export(query, requireUser(request), request.ip);
    return reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${fileName}"`)
      .send(Buffer.from(bytes));
  });

  /** Imports a task package (the ZIP as the body) into the user's local workspace. */
  app.post('/tasks/import', { bodyLimit: PACKAGE_BODY_LIMIT }, async (request): Promise<TaskImportResult> => {
    const query = parseOrThrow(importTasksQuerySchema, request.query);
    if (!Buffer.isBuffer(request.body)) throw AppError.badRequest('Send the package as application/zip');
    return taskPackageService.import(new Uint8Array(request.body), query, requireUser(request), request.ip);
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

  app.post('/tasks/:id/release-lock', { preHandler: app.requirePermission('tasks.releaseLocks') }, async (request): Promise<TaskDetailDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return taskService.releaseLock(id, requireUser(request), request.ip);
  });
};
