import type { FastifyPluginAsync } from 'fastify';
import { listAuditLogsQuerySchema, type AuditFacets, type PaginatedAuditLogs } from '@botream/shared';
import type { AuditService } from '../services/audit-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface AuditRoutesOptions {
  auditService: AuditService;
}

/** The audit log (read only). Admin only. */
export const auditRoutes: FastifyPluginAsync<AuditRoutesOptions> = async (app, { auditService }) => {
  app.addHook('preHandler', app.requirePermission('audit.view'));

  app.get('/audit-logs', async (request): Promise<PaginatedAuditLogs> => auditService.list(parseOrThrow(listAuditLogsQuerySchema, request.query)));

  app.get('/audit-logs/facets', async (): Promise<AuditFacets> => auditService.facets());
};
