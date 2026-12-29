import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  documentationPdfQuerySchema,
  documentationQuerySchema,
  improveDocumentationRequestSchema,
  updateTaskDocumentationRequestSchema,
  type ImproveDocumentationResponse,
  type TaskDocumentationDto,
} from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import type { TaskDocumentationService } from '../services/task-documentation-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });

export interface TaskDocumentationRoutesOptions {
  taskDocumentationService: TaskDocumentationService;
}

/** `attachment; filename="…"` with an ASCII fallback and the UTF-8 name (RFC 6266 / 5987). */
function attachment(fileName: string): string {
  const ascii = fileName.normalize('NFKD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'documentation.pdf';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/**
 * Task documentation. Tasks are seen by people with tasks.edit (public tasks and their own local
 * ones), so they may read the documentation and download the PDF; writing it needs tasks.edit too.
 */
export const taskDocumentationRoutes: FastifyPluginAsync<TaskDocumentationRoutesOptions> = async (app, { taskDocumentationService }) => {
  const viewers = { preHandler: app.requirePermission('tasks.edit') };
  const editors = { preHandler: app.requirePermission('tasks.edit') };

  /** The written parts and the technical summary generated now from the published version or the local copy. */
  app.get('/tasks/:id/documentation', viewers, async (request): Promise<TaskDocumentationDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const { source } = parseOrThrow(documentationQuerySchema, request.query);
    return taskDocumentationService.get(id, source, requireUser(request));
  });

  app.put('/tasks/:id/documentation', editors, async (request): Promise<TaskDocumentationDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(updateTaskDocumentationRequestSchema, request.body);
    return taskDocumentationService.update(id, body, requireUser(request), request.ip);
  });

  /** Improve with AI: a rewritten technical description and tidied notes; nothing is saved. */
  app.post('/tasks/:id/documentation/improve', editors, async (request): Promise<ImproveDocumentationResponse> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const body = parseOrThrow(improveDocumentationRequestSchema, request.body ?? {});
    return taskDocumentationService.improve(id, body, requireUser(request), request.ip);
  });

  app.get('/tasks/:id/documentation.pdf', viewers, async (request, reply) => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    const { source, lang } = parseOrThrow(documentationPdfQuerySchema, request.query);
    const { bytes, fileName } = await taskDocumentationService.pdf(id, source, lang, requireUser(request));
    return reply.header('Content-Disposition', attachment(fileName)).header('Cache-Control', 'no-store').type('application/pdf').send(bytes);
  });
};
