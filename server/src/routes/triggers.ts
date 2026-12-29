import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createTriggerRequestSchema, updateTriggerRequestSchema, type TriggerDto, type TriggerWithToken } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { TriggerService } from '../services/trigger-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

/** What a webhook call may carry. */
const HOOK_BODY_LIMIT = 1024 * 1024;

export interface TriggerRoutesOptions {
  triggerService: TriggerService;
}

/** Event triggers: kept by the roles that build and schedule tasks. */
export const triggerRoutes: FastifyPluginAsync<TriggerRoutesOptions> = async (app, { triggerService }) => {
  app.addHook('preHandler', app.requirePermission('triggers.manage'));

  app.get('/triggers', async (): Promise<TriggerDto[]> => triggerService.list());

  app.post('/triggers', async (request, reply): Promise<TriggerWithToken> => {
    const created = await triggerService.create(parseOrThrow(createTriggerRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return created;
  });

  app.get('/triggers/:id', async (request): Promise<TriggerDto> => triggerService.get(parseOrThrow(idParamsSchema, request.params).id));

  app.put('/triggers/:id', async (request): Promise<TriggerDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return triggerService.update(id, parseOrThrow(updateTriggerRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/triggers/:id', async (request, reply) => {
    await triggerService.delete(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.post('/triggers/:id/token', async (request): Promise<TriggerWithToken> => {
    return triggerService.renewToken(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
  });
};

/**
 * `POST /api/hooks/:id`: outside systems start a webhook trigger's task. No sign-in; the trigger's
 * token goes in the `X-Botream-Token` header (or `?token=`). The body (JSON or text), the query
 * and the content type reach the task as its `trigger` input.
 */
export const hookRoutes: FastifyPluginAsync<TriggerRoutesOptions> = async (app, { triggerService }) => {
  // Any content type: JSON is parsed, everything else arrives as text.
  app.addContentTypeParser('*', { parseAs: 'string', bodyLimit: HOOK_BODY_LIMIT }, (_request, body, done) => done(null, body));

  app.post('/hooks/:id', { config: { public: true }, bodyLimit: HOOK_BODY_LIMIT }, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const query = request.query as Record<string, string | undefined>;
    // X-Robira-Token: callers set up under the product's earlier name keep working.
    const header = request.headers['x-botream-token'] ?? request.headers['x-robira-token'];
    const token = (Array.isArray(header) ? header[0] : header) ?? query.token;
    const { token: _token, ...rest } = query;
    const result = await triggerService.fireWebhook(id, token, {
      Body: request.body ?? null,
      Query: rest,
      ContentType: request.headers['content-type'] ?? null,
      ReceivedAt: new Date().toISOString(),
    });
    reply.status(result.status === 'Failed' ? 409 : 202);
    return { status: result.status, executionId: result.executionId ?? null, message: result.message };
  });
};
