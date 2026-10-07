import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { listTaskTestsQuerySchema, runTaskTestsRequestSchema, saveTaskTestRequestSchema, type TaskTestDto } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { TaskTestService } from '../services/task-test-service.js';
import { parseOrThrow } from '../utils/errors.js';

const taskParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const testParamsSchema = taskParamsSchema.extend({ testId: z.coerce.number().int().positive() });

export interface TaskTestRoutesOptions {
  taskTestService: TaskTestService;
}

/** Tests of a task: kept and run by the roles that build tasks. */
export const taskTestRoutes: FastifyPluginAsync<TaskTestRoutesOptions> = async (app, { taskTestService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer'));

  app.get('/tasks/:id/tests', async (request): Promise<TaskTestDto[]> => {
    const { id } = parseOrThrow(taskParamsSchema, request.params);
    return taskTestService.list(id, parseOrThrow(listTaskTestsQuerySchema, request.query ?? {}).workspace, requireUser(request));
  });

  app.post('/tasks/:id/tests', async (request, reply): Promise<TaskTestDto> => {
    const { id } = parseOrThrow(taskParamsSchema, request.params);
    const test = await taskTestService.create(id, parseOrThrow(saveTaskTestRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return test;
  });

  app.put('/tasks/:id/tests/:testId', async (request): Promise<TaskTestDto> => {
    const { id, testId } = parseOrThrow(testParamsSchema, request.params);
    return taskTestService.update(id, testId, parseOrThrow(saveTaskTestRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/tasks/:id/tests/:testId', async (request, reply) => {
    const { id, testId } = parseOrThrow(testParamsSchema, request.params);
    await taskTestService.delete(id, testId, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  /** Starts the tests; they run one after another in the background (GET follows them). */
  app.post('/tasks/:id/tests/run', async (request, reply): Promise<TaskTestDto[]> => {
    const { id } = parseOrThrow(taskParamsSchema, request.params);
    const tests = await taskTestService.run(id, parseOrThrow(runTaskTestsRequestSchema, request.body ?? {}), requireUser(request), request.ip);
    reply.status(202);
    return tests;
  });
};
