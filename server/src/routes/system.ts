import type { FastifyPluginAsync } from 'fastify';
import { APP_NAME, type HealthResponse, type SystemHealth } from '@botream/shared';
import type { HealthService } from '../services/health-service.js';

const SERVER_VERSION = '1.0.1';

export interface SystemRoutesOptions {
  healthService: HealthService;
}

export const systemRoutes: FastifyPluginAsync<SystemRoutesOptions> = async (app, { healthService }) => {
  // Liveness probe (public, no internals).
  app.get('/health', { config: { public: true } }, async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: SERVER_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  }));

  // SQL Server, scheduler, process and connection details. Answers 503 when the database is down.
  app.get('/health/details', { preHandler: app.requirePermission('system.view') }, async (_request, reply): Promise<SystemHealth> => {
    const health = await healthService.check();
    if (health.status === 'down') reply.status(503);
    return health;
  });
};
