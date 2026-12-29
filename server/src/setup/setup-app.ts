import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  completeSetupRequestSchema,
  databaseConnectionSchema,
  type CompleteSetupResponse,
  type DatabaseCheck,
  type SetupStatus,
} from '@botream/shared';
import { errorHandlerPlugin } from '../plugins/error-handler.js';
import { webAppPlugin } from '../plugins/web-app.js';
import { AppError, parseOrThrow } from '../utils/errors.js';
import { SetupService } from './setup-service.js';

/** `localhost`, `127.0.0.1` or `[::1]`, with or without a port. */
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;

/**
 * Setup is done in a browser on the server itself; the network never sees an unconfigured server's
 * setup API. The Host header must name this machine too: a web page whose name an attacker points
 * at 127.0.0.1 (DNS rebinding) reaches the local address but not with a local name.
 */
export function isFromThisMachine(request: FastifyRequest): boolean {
  const address = request.socket.remoteAddress ?? request.ip;
  const local = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
  return local && LOCAL_HOST.test(request.headers.host ?? '');
}

export interface SetupAppOptions {
  configPath: string;
  webRoot: string | null;
  logLevel: string;
  /** Called after setup has been saved and answered; the caller switches to the normal server. */
  onComplete: () => void;
}

/**
 * The server while it is not set up yet: the web app (which shows the setup wizard), the setup
 * API, and a 503 for every other API call.
 */
export async function buildSetupApp({ configPath, webRoot, logLevel, onComplete }: SetupAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: { level: logLevel } });
  const service = new SetupService(configPath);
  await app.register(errorHandlerPlugin, { serveWebApp: webRoot !== null });
  if (webRoot) await app.register(webAppPlugin, { root: webRoot });

  const requireLocal = async (request: FastifyRequest) => {
    if (!isFromThisMachine(request)) {
      throw new AppError(403, 'SETUP_LOCAL_ONLY', 'Finish the setup in a browser on the server itself (http://localhost)');
    }
  };

  app.get('/api/setup/status', async (request): Promise<SetupStatus> => {
    const local = isFromThisMachine(request);
    // Where the database is, only for the browser that may finish the setup.
    return { setupRequired: true, fromThisMachine: local, preparedDatabase: local ? service.preparedDatabase() : null };
  });

  app.post('/api/setup/test-database', { preHandler: requireLocal }, async (request): Promise<DatabaseCheck> => {
    return service.checkDatabase(parseOrThrow(databaseConnectionSchema, request.body ?? {}));
  });

  /** The connection the server installer prepared (its password never leaves the server). */
  app.post('/api/setup/test-prepared-database', { preHandler: requireLocal }, async (): Promise<DatabaseCheck> => service.checkPreparedDatabase());

  let completing = false;
  app.post('/api/setup/complete', { preHandler: requireLocal }, async (request, reply): Promise<CompleteSetupResponse> => {
    if (completing) throw AppError.conflict('Setup is already running');
    completing = true;
    try {
      const result = await service.complete(parseOrThrow(completeSetupRequestSchema, request.body ?? {}));
      app.log.info({ configPath: result.configPath }, 'Setup finished; starting the server');
      // Switch once the answer is on its way, so the browser gets the result first.
      reply.raw.once('finish', onComplete);
      return result;
    } finally {
      completing = false;
    }
  });

  // Everything else the web app might call before setup (e.g. refreshing a session).
  app.all('/api/*', async () => {
    throw new AppError(503, 'SETUP_REQUIRED', 'Botream is not set up yet: open it in a browser on the server to finish the setup');
  });
  return app;
}
