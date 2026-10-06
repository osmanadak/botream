import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  dashboardQuerySchema,
  failureAnalysisRequestSchema,
  listExecutionsQuerySchema,
  startExecutionRequestSchema,
  type AgentDto,
  type DashboardStats,
  type PaginatedExecutions,
  type ExecutionDto,
  type ExecutionFailureDto,
  type ExecutionLogDto,
  type FailureAnalysis,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { AgentService } from '../services/agent-service.js';
import type { DashboardService } from '../services/dashboard-service.js';
import type { ExecutionService } from '../services/execution-service.js';
import type { FailureAnalysisService } from '../services/failure-analysis-service.js';
import { AppError, parseOrThrow } from '../utils/errors.js';

const executionParamsSchema = z.object({ id: z.string().regex(/^\d+$/, 'Invalid execution id') });

/** Task inputs and the command tree may be large. */
const START_BODY_LIMIT = 5 * 1024 * 1024;

export interface ExecutionRoutesOptions {
  agentService: AgentService;
  executionService: ExecutionService;
  dashboardService: DashboardService;
  failureAnalysisService: FailureAnalysisService;
}

/** Running tasks and watching agents: Admin, Developer and Runner. */
export const executionRoutes: FastifyPluginAsync<ExecutionRoutesOptions> = async (app, { agentService, executionService, dashboardService, failureAnalysisService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer', 'Runner'));

  app.get('/agents', async (): Promise<AgentDto[]> => agentService.list());

  app.post('/executions', { bodyLimit: START_BODY_LIMIT }, async (request, reply): Promise<ExecutionDto> => {
    const body = parseOrThrow(startExecutionRequestSchema, request.body);
    const execution = await executionService.start(body.taskId, body.agentId, body.inputs, requireUser(request), request.ip, body.debug, body.startAt, body.workspace);
    reply.status(201);
    return execution;
  });

  app.get('/executions', async (request): Promise<PaginatedExecutions> => {
    return executionService.list(parseOrThrow(listExecutionsQuerySchema, request.query), requireUser(request));
  });

  app.get('/executions/:id', async (request): Promise<ExecutionDto> => {
    return executionService.getVisible(parseOrThrow(executionParamsSchema, request.params).id, requireUser(request));
  });

  app.get('/executions/:id/logs', async (request): Promise<ExecutionLogDto[]> => {
    return executionService.logs(parseOrThrow(executionParamsSchema, request.params).id, requireUser(request));
  });

  // Why a run failed: the failing line, the variables and whether a screen picture exists.
  app.get('/executions/:id/failure', async (request): Promise<ExecutionFailureDto | null> => {
    return executionService.failure(parseOrThrow(executionParamsSchema, request.params).id, requireUser(request));
  });

  /** Asks the AI model why the run failed; the answer is kept with the failure details. */
  app.post('/executions/:id/failure/analysis', async (request): Promise<FailureAnalysis> => {
    const { id } = parseOrThrow(executionParamsSchema, request.params);
    const { language } = parseOrThrow(failureAnalysisRequestSchema, request.body ?? {});
    return failureAnalysisService.analyze(id, language, requireUser(request), request.ip);
  });

  app.get('/executions/:id/failure/screenshot', async (request, reply) => {
    const picture = await executionService.failureScreenshot(parseOrThrow(executionParamsSchema, request.params).id, requireUser(request));
    if (!picture) throw AppError.notFound('This run has no screen picture');
    // The picture never changes once stored.
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.type(picture.contentType).send(Buffer.from(picture.data));
  });

  app.get('/dashboard/stats', async (request): Promise<DashboardStats> => {
    return dashboardService.stats(requireUser(request), parseOrThrow(dashboardQuerySchema, request.query).days);
  });

  app.post('/executions/:id/cancel', async (request): Promise<ExecutionDto> => {
    const { id } = parseOrThrow(executionParamsSchema, request.params);
    return executionService.cancel(id, requireUser(request), request.ip);
  });

  app.post('/executions/:id/pause', async (request): Promise<ExecutionDto> => {
    const { id } = parseOrThrow(executionParamsSchema, request.params);
    return executionService.pause(id, requireUser(request), request.ip);
  });

  app.post('/executions/:id/resume', async (request): Promise<ExecutionDto> => {
    const { id } = parseOrThrow(executionParamsSchema, request.params);
    return executionService.resume(id, requireUser(request), request.ip);
  });
};
