import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  exploreAnswerSchema,
  generateTaskRequestSchema,
  refineRecordingRequestSchema,
  startExploreRequestSchema,
  type ExploreSessionDto,
  type GenerateTaskResponse,
  type RefineRecordingResponse,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { AiExploreService } from '../services/ai-explore-service.js';
import type { AiTaskService } from '../services/ai-task-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface AiRoutesOptions {
  aiTaskService: AiTaskService;
  aiExploreService: AiExploreService;
}

const exploreParamsSchema = z.object({ id: z.string().uuid() });

/** AI Task Generator for the editor: the tasks.edit permission. */
export const aiRoutes: FastifyPluginAsync<AiRoutesOptions> = async (app, { aiTaskService, aiExploreService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.edit'));

  /** Turns a description into task DSL (only the new commands when appending). */
  app.post('/ai/generate-task', async (request): Promise<GenerateTaskResponse> => {
    const body = parseOrThrow(generateTaskRequestSchema, request.body ?? {});
    return aiTaskService.generate(body, requireUser(request), request.ip);
  });

  /** Turns the commands of a recording into a clean task; element locators stay as recorded. */
  app.post('/ai/refine-recording', async (request): Promise<RefineRecordingResponse> => {
    const body = parseOrThrow(refineRecordingRequestSchema, request.body ?? {});
    return aiTaskService.refineRecording(body, requireUser(request), request.ip);
  });

  /** Starts an exploration: the model drives a browser on the agent and the steps are recorded. The page polls it. */
  app.post('/ai/explore', async (request, reply): Promise<ExploreSessionDto> => {
    const body = parseOrThrow(startExploreRequestSchema, request.body ?? {});
    const session = await aiExploreService.start(body, requireUser(request), request.ip);
    return reply.status(201).send(session);
  });

  app.get('/ai/explore/:id', async (request): Promise<ExploreSessionDto> =>
    aiExploreService.get(parseOrThrow(exploreParamsSchema, request.params).id, requireUser(request)),
  );

  /** The person's answer to the exploration's question (approve a click, logged in, helped). */
  app.post('/ai/explore/:id/answer', async (request): Promise<ExploreSessionDto> =>
    aiExploreService.answer(parseOrThrow(exploreParamsSchema, request.params).id, requireUser(request), parseOrThrow(exploreAnswerSchema, request.body ?? {})),
  );

  app.post('/ai/explore/:id/stop', async (request): Promise<ExploreSessionDto> =>
    aiExploreService.stop(parseOrThrow(exploreParamsSchema, request.params).id, requireUser(request)),
  );
};