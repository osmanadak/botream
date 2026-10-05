import type { FastifyPluginAsync } from 'fastify';
import { generateTaskRequestSchema, refineRecordingRequestSchema, type GenerateTaskResponse, type RefineRecordingResponse } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { AiTaskService } from '../services/ai-task-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface AiRoutesOptions {
  aiTaskService: AiTaskService;
}

/** AI Task Generator for the editor: Admin and Developer. */
export const aiRoutes: FastifyPluginAsync<AiRoutesOptions> = async (app, { aiTaskService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer'));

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
};
