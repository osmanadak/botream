import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  addWorkItemsRequestSchema,
  createWorkQueueRequestSchema,
  listWorkItemsQuerySchema,
  updateWorkQueueRequestSchema,
  type AddWorkItemResult,
  type PaginatedWorkItems,
  type WorkItemDto,
  type WorkQueueDto,
} from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { QueueService } from '../services/queue-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const itemParamsSchema = idParamsSchema.extend({ itemId: z.string().regex(/^\d+$/, 'Invalid item id') });

/** Bulk loads may carry thousands of items. */
const ITEMS_BODY_LIMIT = 20 * 1024 * 1024;

export interface QueueRoutesOptions {
  queueService: QueueService;
}

/** Work queues: everyone who runs tasks may look; Admins and Developers change them. */
export const queueRoutes: FastifyPluginAsync<QueueRoutesOptions> = async (app, { queueService }) => {
  app.addHook('preHandler', app.requireRole('Admin', 'Developer', 'Runner'));

  app.get('/queues', async (): Promise<WorkQueueDto[]> => queueService.list());

  app.post('/queues', async (request, reply): Promise<WorkQueueDto> => {
    const queue = await queueService.create(parseOrThrow(createWorkQueueRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return queue;
  });

  app.get('/queues/:id', async (request): Promise<WorkQueueDto> => queueService.get(parseOrThrow(idParamsSchema, request.params).id));

  app.put('/queues/:id', async (request): Promise<WorkQueueDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return queueService.update(id, parseOrThrow(updateWorkQueueRequestSchema, request.body), requireUser(request), request.ip);
  });

  app.delete('/queues/:id', async (request, reply) => {
    await queueService.delete(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.get('/queues/:id/items', async (request): Promise<PaginatedWorkItems> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return queueService.items(id, parseOrThrow(listWorkItemsQuerySchema, request.query));
  });

  // One item or a list of them (bulk load); answers one result per item, in order.
  app.post('/queues/:id/items', { bodyLimit: ITEMS_BODY_LIMIT }, async (request, reply): Promise<AddWorkItemResult[]> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(addWorkItemsRequestSchema, request.body);
    const results = await queueService.addItems(id, Array.isArray(body) ? body : [body], requireUser(request));
    reply.status(201);
    return results;
  });

  app.post('/queues/:id/items/:itemId/retry', async (request): Promise<WorkItemDto> => {
    const { id, itemId } = parseOrThrow(itemParamsSchema, request.params);
    return queueService.retryItem(id, itemId, requireUser(request));
  });

  app.delete('/queues/:id/items/:itemId', async (request, reply) => {
    const { id, itemId } = parseOrThrow(itemParamsSchema, request.params);
    await queueService.deleteItem(id, itemId, requireUser(request));
    return reply.status(204).send();
  });
};
