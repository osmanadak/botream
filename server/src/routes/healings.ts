import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { healingLookupRequestSchema, type HealingSuggestion } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { HealingService } from '../services/healing-service.js';
import { parseOrThrow } from '../utils/errors.js';

const commandParamsSchema = z.object({ commandId: z.string().min(1).max(100) });
const dismissQuerySchema = z.object({ applied: z.enum(['true', 'false']).optional() });

export interface HealingRoutesOptions {
  healingService: HealingService;
}

/** Self-healing suggestions for the editor (task authors: Admin and Developer). */
export const healingRoutes: FastifyPluginAsync<HealingRoutesOptions> = async (app, { healingService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer'));

  /** A POST because a task can have thousands of command ids. */
  app.post('/healings/lookup', async (request): Promise<HealingSuggestion[]> =>
    healingService.lookup(parseOrThrow(healingLookupRequestSchema, request.body).commandIds),
  );

  /** `?applied=true` when the suggested locator was put into the command (recorded as such in the audit log). */
  app.delete('/healings/:commandId', async (request, reply) => {
    const { commandId } = parseOrThrow(commandParamsSchema, request.params);
    const { applied } = parseOrThrow(dismissQuerySchema, request.query);
    await healingService.dismiss(commandId, requireUser(request), request.ip, applied === 'true');
    return reply.status(204).send();
  });
};
