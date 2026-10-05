import type { FastifyPluginAsync } from 'fastify';
import { selectorHealthQuerySchema, type SelectorHealthReport, type SelectorHealthSummary } from '@task1/shared';
import type { SelectorHealthService } from '../services/selector-health-service.js';
import { parseOrThrow } from '../utils/errors.js';

export interface SelectorHealthRoutesOptions {
  selectorHealthService: SelectorHealthService;
}

/** Selector health: the figures for the dashboard, and the report of every selector for task authors. */
export const selectorHealthRoutes: FastifyPluginAsync<SelectorHealthRoutesOptions> = async (app, { selectorHealthService }) => {
  app.get('/selector-health/summary', { preHandler: app.requireRole('Admin', 'Developer', 'Runner') }, async (request): Promise<SelectorHealthSummary> =>
    selectorHealthService.summary(parseOrThrow(selectorHealthQuerySchema, request.query).days),
  );

  app.get('/selector-health', { preHandler: app.requireRole('Admin', 'Developer') }, async (request): Promise<SelectorHealthReport> =>
    selectorHealthService.report(parseOrThrow(selectorHealthQuerySchema, request.query).days),
  );
};
