import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { completeHumanTaskRequestSchema, type HumanTaskDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { HumanTaskService } from '../services/human-task-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const listQuerySchema = z.object({ view: z.enum(['open', 'done']).default('open') });

export interface HumanTaskRoutesOptions {
  humanTaskService: HumanTaskService;
}

/** The Inbox: every signed-in user sees the human tasks meant for them (Admins see all). */
export const humanTaskRoutes: FastifyPluginAsync<HumanTaskRoutesOptions> = async (app, { humanTaskService }) => {
  app.get('/human-tasks', async (request): Promise<HumanTaskDto[]> => humanTaskService.list(requireUser(request), parseOrThrow(listQuerySchema, request.query).view));

  app.get('/human-tasks/:id', async (request): Promise<HumanTaskDto> => humanTaskService.get(parseOrThrow(idParamsSchema, request.params).id, requireUser(request)));

  app.get('/human-tasks/:id/attachment', async (request, reply) => {
    const file = await humanTaskService.attachment(parseOrThrow(idParamsSchema, request.params).id, requireUser(request));
    return reply
      .header('content-type', file.contentType)
      // Shown in the page, never run there: a script in an "HTML" file stays text.
      .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`)
      .header('x-content-type-options', 'nosniff')
      .header('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox")
      .send(file.data);
  });

  app.post('/human-tasks/:id/complete', async (request): Promise<HumanTaskDto> =>
    humanTaskService.complete(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), parseOrThrow(completeHumanTaskRequestSchema, request.body), request.ip),
  );
};
