import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createGlobalValueRequestSchema, updateGlobalValueRequestSchema, type GlobalValueDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { GlobalValueService } from '../services/global-value-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

/** A list or table value may be large. */
const BODY_LIMIT = 2 * 1024 * 1024;

export interface GlobalValueRoutesOptions {
  globalValueService: GlobalValueService;
}

/** Global values ($Global.Name$): kept by the roles that build tasks. */
export const globalValueRoutes: FastifyPluginAsync<GlobalValueRoutesOptions> = async (app, { globalValueService }) => {
  app.addHook('preHandler', app.requirePermission('globals.manage'));

  app.get('/global-values', async (): Promise<GlobalValueDto[]> => globalValueService.list());

  app.post('/global-values', { bodyLimit: BODY_LIMIT }, async (request, reply): Promise<GlobalValueDto> => {
    const global = await globalValueService.create(parseOrThrow(createGlobalValueRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return global;
  });

  app.put('/global-values/:id', { bodyLimit: BODY_LIMIT }, async (request): Promise<GlobalValueDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return globalValueService.update(id, parseOrThrow(updateGlobalValueRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/global-values/:id', async (request, reply) => {
    await globalValueService.delete(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
    return reply.status(204).send();
  });
};
