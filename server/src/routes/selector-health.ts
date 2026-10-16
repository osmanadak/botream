import type { FastifyPluginAsync } from 'fastify';
import { selectorHealthQuerySchema, type SelectorHealthReport, type SelectorHealthSummary } from '@task1/shared';
import { requireUser } from '../plugins/auth.js';
import type { SelectorHealthService } from '../services/selector-health-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface SelectorHealthRoutesOptions {
  selectorHealthService: SelectorHealthService;
}

/** Selector health: the figures for the dashboard, and the report of every selector for task authors. */
export const selectorHealthRoutes: FastifyPluginAsync<SelectorHealthRoutesOptions> = async (app, { selectorHealthService }) => {
  app.get('/selector-health/summary', { preHandler: app.requirePermission('tasks.run', 'tasks.edit') }, async (request): Promise<SelectorHealthSummary> =>
    selectorHealthService.summary(parseOrThrow(selectorHealthQuerySchema, request.query).days),
  );

  // The viewer's report: public runs, and runs of their own local copies.
  app.get('/selector-health', { preHandler: app.requirePermission('tasks.edit') }, async (request): Promise<SelectorHealthReport> =>
    selectorHealthService.report(parseOrThrow(selectorHealthQuerySchema, request.query).days, requireUser(request).id),
  );
};
