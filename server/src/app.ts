import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Env } from './config/env.js';
import { authPlugin } from './plugins/auth.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { prismaPlugin } from './plugins/prisma.js';
import { authRoutes } from './routes/auth.js';
import { folderRoutes } from './routes/folders.js';
import { systemRoutes } from './routes/system.js';
import { taskRoutes } from './routes/tasks.js';
import { userRoutes } from './routes/users.js';
import { AuditService } from './services/audit-service.js';
import { AuthService } from './services/auth-service.js';
import { FolderService } from './services/folder-service.js';
import { TaskService } from './services/task-service.js';
import { UserService } from './services/user-service.js';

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

export async function buildApp(env: Env): Promise<FastifyInstance> {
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

  return app;
}
