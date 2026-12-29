import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { performanceQuerySchema, saveBusinessUnitRequestSchema, type BusinessUnitDto, type PerformanceReport } from '@botream/shared';
import { requireUser } from '../plugins/auth.js';
import { can } from '../services/access-service.js';
import type { PerformanceService } from '../services/performance-service.js';
import { parseOrThrow } from '../utils/errors.js';

const idParamsSchema = z.object({ id: z.coerce.number().int().positive() });
const listUnitsQuerySchema = z.object({ includeInactive: z.enum(['true', 'false']).optional() });

export interface PerformanceRoutesOptions {
  performanceService: PerformanceService;
}

/**
 * Business units (read by everyone who edits tasks, changed with performance.view) and the
 * performance report (performance.view: it shows what every robot and department does).
 */
export const performanceRoutes: FastifyPluginAsync<PerformanceRoutesOptions> = async (app, { performanceService }) => {
  const editors = { preHandler: app.requirePermission('tasks.edit', 'performance.view') };
  const adminOnly = { preHandler: app.requirePermission('performance.view') };

  app.get('/business-units', editors, async (request): Promise<BusinessUnitDto[]> => {
    const { includeInactive } = parseOrThrow(listUnitsQuerySchema, request.query);
    return performanceService.listBusinessUnits(includeInactive === 'true' && can(requireUser(request), 'performance.view'));
  });

  app.post('/business-units', adminOnly, async (request, reply): Promise<BusinessUnitDto> => {
    const unit = await performanceService.createBusinessUnit(parseOrThrow(saveBusinessUnitRequestSchema, request.body), requireUser(request), request.ip);
    reply.status(201);
    return unit;
  });

  app.put('/business-units/:id', adminOnly, async (request): Promise<BusinessUnitDto> => {
    const { id } = parseOrThrow(idParamsSchema, request.params);
    return performanceService.updateBusinessUnit(id, parseOrThrow(saveBusinessUnitRequestSchema.partial(), request.body), requireUser(request), request.ip);
  });

  app.delete('/business-units/:id', adminOnly, async (request, reply) => {
    await performanceService.deleteBusinessUnit(parseOrThrow(idParamsSchema, request.params).id, requireUser(request), request.ip);
    return reply.status(204).send();
  });

  app.get('/performance', adminOnly, async (request): Promise<PerformanceReport> => performanceService.report(parseOrThrow(performanceQuerySchema, request.query)));

  /** The same report as an Excel workbook (summary + every record of the period). */
  app.get('/performance/export', adminOnly, async (request, reply) => {
    const query = parseOrThrow(performanceQuerySchema, request.query);
    const workbook = await performanceService.exportWorkbook(query);
    const stamp = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Disposition', `attachment; filename="botream-performance-${stamp}.xlsx"`)
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(workbook);
  });
};
