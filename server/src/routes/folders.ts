import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { createFolderRequestSchema, listFoldersQuerySchema, updateFolderRequestSchema, type FolderDto } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { FolderService } from '../services/folder-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface FolderRoutesOptions {
  folderService: FolderService;
}

/** Task folders: the tasks.edit permission. */
export const folderRoutes: FastifyPluginAsync<FolderRoutesOptions> = async (app, { folderService }) => {
  app.addHook('preHandler', app.requirePermission('tasks.edit'));

  app.get('/folders', async (request): Promise<FolderDto[]> => {
    const { workspace } = parseOrThrow(listFoldersQuerySchema, request.query);
    return folderService.list(requireUser(request), workspace);
  });

  app.post('/folders', async (request, reply): Promise<FolderDto> => {
    const body = parseOrThrow(createFolderRequestSchema, request.body);
    const folder = await folderService.create(body, requireUser(request));
    reply.status(201);
    return folder;
  });

  app.put('/folders/:id', async (request): Promise<FolderDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return folderService.update(id, parseOrThrow(updateFolderRequestSchema, request.body), requireUser(request));
  });

  app.delete('/folders/:id', async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    await folderService.delete(id);
    return reply.status(204).send();
  });
};
