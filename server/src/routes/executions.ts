import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  listExecutionsQuerySchema,
  startExecutionRequestSchema,
  type AgentDto,
  type ExecutionDto,
  type ExecutionLogDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { AgentService } from '../services/agent-service.js';
import type { ExecutionService } from '../services/execution-service.js';
import { parseOrThrow } from '../utils/errors.js';

const executionParamsSchema = z.object({ id: z.string().regex(/^\d+$/, 'Invalid execution id') });

/** Task inputs and the command tree may be large. */
const START_BODY_LIMIT = 5 * 1024 * 1024;

export interface ExecutionRoutesOptions {
  agentService: AgentService;
  executionService: ExecutionService;
}

/** Running tasks and watching agents: Admin, Developer and Runner. */
export const executionRoutes: FastifyPluginAsync<ExecutionRoutesOptions> = async (app, { agentService, executionService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer', 'Runner'));

  app.get('/agents', async (): Promise<AgentDto[]> => agentService.list());

  app.post('/executions', { bodyLimit: START_BODY_LIMIT }, async (request, reply): Promise<ExecutionDto> => {
    const body = parseOrThrow(startExecutionRequestSchema, request.body);
    const execution = await executionService.start(body.taskId, body.agentId, body.inputs, requireUser(request), request.ip);
    reply.status(201);
    return execution;
  });

  app.get('/executions', async (request): Promise<ExecutionDto[]> => {
    return executionService.list(parseOrThrow(listExecutionsQuerySchema, request.query));
  });

  app.get('/executions/:id', async (request): Promise<ExecutionDto> => {
    return executionService.get(parseOrThrow(executionParamsSchema, request.params).id);
  });

  app.get('/executions/:id/logs', async (request): Promise<ExecutionLogDto[]> => {
    return executionService.logs(parseOrThrow(executionParamsSchema, request.params).id);
  });

  app.post('/executions/:id/cancel', async (request): Promise<ExecutionDto> => {
    const { id } = parseOrThrow(executionParamsSchema, request.params);
    return executionService.cancel(id, requireUser(request), request.ip);
  });
};
