import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Env } from './config/env.js';
import { authPlugin } from './plugins/auth.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { prismaPlugin } from './plugins/prisma.js';
import { authRoutes } from './routes/auth.js';
import { captureRoutes } from './routes/captures.js';
import { credentialRoutes } from './routes/credentials.js';
import { scheduleRoutes } from './routes/schedules.js';
import { executionRoutes } from './routes/executions.js';
import { folderRoutes } from './routes/folders.js';
import { systemRoutes } from './routes/system.js';
import { taskRoutes } from './routes/tasks.js';
import { userRoutes } from './routes/users.js';
import { vaultRoutes } from './routes/vaults.js';
import { AgentService } from './services/agent-service.js';
import { DashboardService } from './services/dashboard-service.js';
import { AuditService } from './services/audit-service.js';
import { CaptureService } from './services/capture-service.js';
import { ExecutionService } from './services/execution-service.js';
import { AuthService } from './services/auth-service.js';
import { FolderService } from './services/folder-service.js';
import { TaskService } from './services/task-service.js';
import { UserService } from './services/user-service.js';
import { VaultService } from './services/vault-service.js';
import { ScheduleService } from './services/schedule-service.js';
import { Scheduler } from './services/scheduler.js';
import { SecretBox } from './utils/secret-box.js';
import { attachSocketServer } from './socket/index.js';
import { RealtimeHub } from './socket/realtime-hub.js';

function buildLoggerOptions(env: Env): FastifyServerOptions['logger'] {
  const redact = ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'];
  if (env.NODE_ENV === 'development') {
    return {
      level: env.LOG_LEVEL,
      redact,
      transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
    };
  }
  return { level: env.LOG_LEVEL, redact };
}

export interface BuildAppOptions {
  /** Socket.io for agents and live monitoring (default true; tests that only call routes turn it off). */
  realtime?: boolean;
  /** BullMQ schedules (default true). */
  scheduler?: boolean;
}

export async function buildApp(env: Env, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: buildLoggerOptions(env) });

  await app.register(errorHandlerPlugin);
  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    credentials: true,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(prismaPlugin, { databaseUrl: env.DATABASE_URL });
  await app.register(authPlugin, { accessSecret: env.JWT_ACCESS_SECRET });

  const auditService = new AuditService(app.prisma);
  const userService = new UserService(app.prisma, auditService);
  const authService = new AuthService(app.prisma, auditService, {
    accessSecret: env.JWT_ACCESS_SECRET,
    accessTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
    refreshReuseGraceSeconds: env.REFRESH_REUSE_GRACE_SECONDS,
  });

  await app.register(systemRoutes, { prefix: '/api/system' });
  await app.register(authRoutes, {
    prefix: '/api/auth',
    authService,
    userService,
    cookieSecure: env.COOKIE_SECURE,
    loginRateLimitPerMinute: env.LOGIN_RATE_LIMIT_PER_MINUTE,
  });
  await app.register(userRoutes, { prefix: '/api', userService });

  const folderService = new FolderService(app.prisma);
  const taskService = new TaskService(app.prisma, folderService, auditService);
  await app.register(folderRoutes, { prefix: '/api', folderService });
  await app.register(taskRoutes, { prefix: '/api', taskService });

  const hub = new RealtimeHub();
  const agentService = new AgentService(app.prisma, hub);
  const executionService = new ExecutionService(app.prisma, hub, auditService);
  const dashboardService = new DashboardService(app.prisma, agentService);
  await app.register(executionRoutes, { prefix: '/api', agentService, executionService, dashboardService });
  const vaultService = new VaultService(app.prisma, new SecretBox(env.CREDENTIAL_ENCRYPTION_KEY), auditService);
  await app.register(vaultRoutes, { prefix: '/api', vaultService });
  await app.register(credentialRoutes, { prefix: '/api', vaultService });

  // Cron times are evaluated in the server's time zone, in Redis and when showing next runs.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scheduler = new Scheduler(env.REDIS_URL, env.QUEUE_PREFIX, timeZone, app.log);
  const scheduleService = new ScheduleService(app.prisma, executionService, scheduler, auditService, timeZone);
  await app.register(scheduleRoutes, { prefix: '/api', scheduleService });
  app.addHook('onClose', async () => {
    await scheduler.close();
  });

  const captureService = new CaptureService(app.prisma, hub);
  await app.register(captureRoutes, { prefix: '/api', captureService });

  if (options.realtime !== false) {
    // Nothing survives a restart: agents reconnect and in-flight executions lost their agent.
    await agentService.markAllOffline();
    await executionService.failAllActive('The server restarted during the execution');
    attachSocketServer(app, {
      corsOrigins: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
      accessSecret: env.JWT_ACCESS_SECRET,
      agentRegistrationToken: env.AGENT_REGISTRATION_TOKEN,
      hub,
      agentService,
      executionService,
      captureService,
      vaultService,
      auditService,
    });
    if (!env.AGENT_REGISTRATION_TOKEN) app.log.warn('AGENT_REGISTRATION_TOKEN is not set: agents cannot connect');
  }
  if (options.scheduler !== false) {
    await scheduler.start((id, reason) => scheduleService.trigger(id, reason), () => scheduleService.activeForSync());
  }

  return app;
}
