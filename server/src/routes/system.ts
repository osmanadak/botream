import type { FastifyPluginAsync } from 'fastify';
import { APP_NAME, type HealthResponse } from '@task1/shared';

const SERVER_VERSION = '0.1.0';

export const systemRoutes: FastifyPluginAsync = async (app) => {
  // Liveness probe. Detailed health (SQL Server, Redis) is added in Phase 17.
  app.get('/health', { config: { public: true } }, async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: SERVER_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  }));
};
