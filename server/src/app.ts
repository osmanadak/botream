import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import type { Env } from './config/env.js';
import { authPlugin } from './plugins/auth.js';
import { errorHandlerPlugin } from './plugins/error-handler.js';
import { openApiPlugin } from './plugins/openapi.js';
import { prismaPlugin } from './plugins/prisma.js';
import { agentRoutes } from './routes/agents.js';
import { auditRoutes } from './routes/audit.js';
import { authRoutes } from './routes/auth.js';
import type { SetupStatus } from '@task1/shared';
import { resolveWebRoot, webAppPlugin } from './plugins/web-app.js';
import { isFromThisMachine } from './setup/setup-app.js';
import { aiRoutes } from './routes/ai.js';
import { captureRoutes } from './routes/captures.js';
import { credentialRoutes } from './routes/credentials.js';
import { performanceRoutes } from './routes/performance.js';
import { queueRoutes } from './routes/queues.js';
import { globalValueRoutes } from './routes/global-values.js';
import { hookRoutes, triggerRoutes } from './routes/triggers.js';
import { scheduleRoutes } from './routes/schedules.js';
import { executionRoutes } from './routes/executions.js';
import { folderRoutes } from './routes/folders.js';
import { settingsRoutes } from './routes/settings.js';
import { systemRoutes } from './routes/system.js';
import { taskRoutes } from './routes/tasks.js';
import { taskDocumentationRoutes } from './routes/task-documentation.js';
import { TaskDocumentationService } from './services/task-documentation-service.js';
import { userRoutes } from './routes/users.js';
import { vaultRoutes } from './routes/vaults.js';
import { AccessService } from './services/access-service.js';
import { LICENSE_PUBLIC_KEY_PEM } from './licensing/license-public-key.js';
import { readMachineId, serverKeyFor } from './licensing/server-key.js';
import { licenseStateSecret, machineStateStores, type LicenseStateStore } from './licensing/license-state.js';
import { LicenseService } from './licensing/license-service.js';
import { licenseRoutes } from './routes/license.js';
import { AgentGroupService } from './services/agent-group-service.js';
import { AgentService } from './services/agent-service.js';
import { HealthService } from './services/health-service.js';
import { MailService, type MailTransport } from './services/mail-service.js';
import { MaintenanceService } from './services/maintenance-service.js';
import { SettingsService } from './services/settings-service.js';
import { AiClient, type FetchLike } from './services/ai-client.js';
import { AiTaskService } from './services/ai-task-service.js';
import { FailureAnalysisService } from './services/failure-analysis-service.js';
import { HealingService } from './services/healing-service.js';
import { RunWatchService } from './services/run-watch-service.js';
import { SelectorHealthService } from './services/selector-health-service.js';
import { AiCommandService } from './services/ai-command-service.js';
import { AiExploreService } from './services/ai-explore-service.js';
import { healingRoutes } from './routes/healings.js';
import { selectorHealthRoutes } from './routes/selector-health.js';
import { DashboardService } from './services/dashboard-service.js';
import { AuditService } from './services/audit-service.js';
import { CaptureService } from './services/capture-service.js';
import { ExecutionService } from './services/execution-service.js';
import { AuthService } from './services/auth-service.js';
import { FolderService } from './services/folder-service.js';
import { TaskPackageService } from './services/task-package-service.js';
import { TaskService } from './services/task-service.js';
import { UserService } from './services/user-service.js';
import { PerformanceService } from './services/performance-service.js';
import { QueueService } from './services/queue-service.js';
import { GlobalValueService } from './services/global-value-service.js';
import { TriggerService } from './services/trigger-service.js';
import { WakeService, type WakeSender } from './services/wake-service.js';
import { HumanTaskService } from './services/human-task-service.js';
import { humanTaskRoutes } from './routes/human-tasks.js';
import { DirectoryService, type DirectoryConnect } from './services/directory-service.js';
import { VaultService } from './services/vault-service.js';
import { ScheduleService } from './services/schedule-service.js';
import { Scheduler } from './services/scheduler.js';
import { SecretBox } from './utils/secret-box.js';
import { securityHeadersPlugin } from './plugins/security-headers.js';
import { attachSocketServer } from './socket/index.js';
import { RealtimeHub } from './socket/realtime-hub.js';

/** A URL for the log: secrets passed as query parameters (a webhook's `?token=`) are hidden. */
export function urlForLog(url: string): string {
  return url.replace(/([?&](?:token|access_token)=)[^&#]*/gi, '$1[Redacted]');
}

interface LoggedRequest {
  method: string;
  url: string;
  host?: string;
  ip?: string;
  socket?: { remotePort?: number };
}

function buildLoggerOptions(env: Env): FastifyServerOptions['logger'] {
  const redact = ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'];
  // Fastify's own request fields, with the URL cleaned.
  const serializers = {
    req: (request: LoggedRequest) => ({ method: request.method, url: urlForLog(request.url), host: request.host, remoteAddress: request.ip, remotePort: request.socket?.remotePort }),
  };
  if (env.NODE_ENV === 'development') {
    return {
      level: env.LOG_LEVEL,
      redact,
      serializers,
      transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } },
    };
  }
  return { level: env.LOG_LEVEL, redact, serializers };
}

export interface BuildAppOptions {
  /** Socket.io for agents and live monitoring (default true; tests that only call routes turn it off). */
  realtime?: boolean;
  /** Runs schedules when they are due (default true). */
  scheduler?: boolean;
  /** Replaces SMTP delivery (tests). */
  mailTransport?: MailTransport;
  /** Replaces the HTTP client of the AI Task Generator (tests). */
  aiFetch?: FetchLike;
  /** Replaces the LDAP client of directory sign-in (tests). */
  directoryConnect?: DirectoryConnect;
  /** How often events waiting for a free agent are retried (default 10 s; tests use less). */
  triggerRetryMs?: number;
  /** How often running executions are checked for their run time limit and unusual length (default 30 s; tests use less). */
  runWatchMs?: number;
  /** Replaces the UDP sender of Wake-on-LAN packets (tests). */
  wakeSender?: WakeSender;
  /** PEM of the key that verifies license files (default: the built-in one; tests use their own). */
  licensePublicKey?: string;
  /** PEM of the key agent installers are signed with (default: the build's; tests use their own). */
  updateSigningPublicKey?: string;
  /** The current time for licensing (tests move it to check trials and expiry). */
  licenseClock?: () => Date;
  /** This server's key for licensing (default: derived from the machine; tests use their own). */
  serverKey?: string;
  /** Copies of the license state outside the database (default: a file and the registry; none in tests). */
  licenseStateStores?: LicenseStateStore[];
  /** Where log lines go instead of stdout (tests check that secrets never reach the log). */
  logStream?: { write(line: string): void };
}

export async function buildApp(env: Env, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const loggerOptions = buildLoggerOptions(env);
  const serverOptions: FastifyServerOptions = {
    logger: options.logStream && typeof loggerOptions === 'object' ? { ...loggerOptions, transport: undefined, stream: options.logStream } : loggerOptions,
    // Behind a reverse proxy: the client's address and protocol from X-Forwarded-* (see TRUST_PROXY).
    trustProxy: env.TRUST_PROXY,
  };
  const app = Fastify(serverOptions);
  await app.register(securityHeadersPlugin);

  const webRoot = resolveWebRoot(env.WEB_ROOT);
  await app.register(errorHandlerPlugin, { serveWebApp: webRoot !== null });
  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(',').map((origin) => origin.trim()),
    credentials: true,
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  await app.register(prismaPlugin, { databaseUrl: env.DATABASE_URL });
  const accessService = new AccessService(app.prisma);
  await app.register(authPlugin, { accessSecret: env.JWT_ACCESS_SECRET, access: accessService });
  // Before the routes: it documents every route registered after it.
  if (env.API_DOCS ?? env.NODE_ENV !== 'production') await app.register(openApiPlugin, { version: '0.1.16' });
  if (webRoot) await app.register(webAppPlugin, { root: webRoot });

  const auditService = new AuditService(app.prisma);
  // Tests give their own server key; it then also seals the license state.
  const machineId = options.serverKey ?? readMachineId();
  const licenseService = new LicenseService(app.prisma, auditService, accessService, {
    publicKeyPem: options.licensePublicKey ?? LICENSE_PUBLIC_KEY_PEM,
    serverKey: options.serverKey ?? serverKeyFor(machineId),
    stateSecret: licenseStateSecret(machineId),
    machineStateStores: options.licenseStateStores ?? (env.NODE_ENV === 'test' ? [] : machineStateStores()),
    now: options.licenseClock,
    warn: (message) => app.log.warn(message),
  });
  // The trial starts at the first start (after migrations; a failure here only delays it to the first status check).
  app.addHook('onReady', async () => {
    await licenseService.ensureTrialStarted().catch((error: unknown) => app.log.warn({ err: error }, 'Recording the trial start failed'));
  });
  const secretBox = new SecretBox(env.CREDENTIAL_ENCRYPTION_KEY);
  const settingsService = new SettingsService(app.prisma, secretBox, auditService);
  const mailService = new MailService(app.prisma, settingsService, auditService, options.mailTransport);
  const maintenanceService = new MaintenanceService(app.prisma, settingsService, mailService, auditService, app.log);
  const userService = new UserService(app.prisma, auditService, accessService, licenseService);
  const directoryService = new DirectoryService(settingsService, options.directoryConnect, app.prisma);
  const authService = new AuthService(
    app.prisma,
    auditService,
    {
      accessSecret: env.JWT_ACCESS_SECRET,
      accessTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      refreshReuseGraceSeconds: env.REFRESH_REUSE_GRACE_SECONDS,
    },
    directoryService,
    accessService,
    licenseService,
  );

  await app.register(authRoutes, {
    prefix: '/api/auth',
    authService,
    userService,
    cookieSecure: env.COOKIE_SECURE,
    loginRateLimitPerMinute: env.LOGIN_RATE_LIMIT_PER_MINUTE,
  });
  // The web app asks this first; while the server is not set up, the setup app answers it instead.
  app.get('/api/setup/status', { config: { public: true } }, async (request): Promise<SetupStatus> => ({
    setupRequired: false,
    fromThisMachine: isFromThisMachine(request),
  }));
  await app.register(userRoutes, { prefix: '/api', userService });
  await app.register(settingsRoutes, { prefix: '/api', settingsService, mailService, maintenanceService, directoryService, auditService });
  await app.register(auditRoutes, { prefix: '/api', auditService });
  await app.register(licenseRoutes, { prefix: '/api', licenseService });

  const folderService = new FolderService(app.prisma);
  const taskService = new TaskService(app.prisma, folderService, auditService);
  await app.register(folderRoutes, { prefix: '/api', folderService });
  const taskPackageService = new TaskPackageService(app.prisma, folderService, auditService);
  await app.register(taskRoutes, { prefix: '/api', taskService, taskPackageService });

  const hub = new RealtimeHub();
  const wakeService = new WakeService(app.prisma, hub, app.log, options.wakeSender);
  const agentService = new AgentService(app.prisma, hub, settingsService, auditService, wakeService, licenseService);
  const globalValueService = new GlobalValueService(app.prisma, auditService);
  await app.register(globalValueRoutes, { prefix: '/api', globalValueService });
  const executionService = new ExecutionService(app.prisma, hub, auditService, settingsService, globalValueService, licenseService);
  executionService.onFinished(
    (execution) => void maintenanceService.onExecutionFinished(execution).catch((error: unknown) => app.log.error({ err: error }, 'Failure notification failed')),
  );
  await app.register(agentRoutes, {
    prefix: '/api',
    agentService,
    agentGroupService: new AgentGroupService(app.prisma, auditService),
    auditService,
    agentRegistrationToken: env.AGENT_REGISTRATION_TOKEN ?? null,
    downloadsDir: webRoot ? join(webRoot, 'downloads') : null,
    settingsService,
    ...(options.updateSigningPublicKey ? { updateSigningPublicKey: options.updateSigningPublicKey } : {}),
  });
  const dashboardService = new DashboardService(app.prisma, agentService);
  const aiClient = new AiClient(settingsService, options.aiFetch);
  const aiCommandService = new AiCommandService(app.prisma, aiClient, settingsService, auditService);
  const failureAnalysisService = new FailureAnalysisService(app.prisma, executionService, aiClient, settingsService, auditService);
  await app.register(executionRoutes, { prefix: '/api', executionService, dashboardService, failureAnalysisService });
  const healingService = new HealingService(app.prisma, auditService);
  await app.register(healingRoutes, { prefix: '/api', healingService });
  const selectorHealthService = new SelectorHealthService(app.prisma, settingsService, mailService, app.log);
  await app.register(selectorHealthRoutes, { prefix: '/api', selectorHealthService });
  const vaultService = new VaultService(app.prisma, secretBox, auditService, accessService);
  await app.register(vaultRoutes, { prefix: '/api', vaultService });
  await app.register(credentialRoutes, { prefix: '/api', vaultService });
  const triggerService = new TriggerService(app.prisma, hub, executionService, vaultService, auditService);
  agentService.onApproved((agentId) => void triggerService.syncAgent(agentId).catch((error: unknown) => app.log.error({ err: error }, 'Sending triggers to the agent failed')));
  await app.register(triggerRoutes, { prefix: '/api', triggerService });
  await app.register(hookRoutes, { prefix: '/api', triggerService });

  // Cron times are evaluated in the server's time zone, when running and when showing next runs.
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const scheduler = new Scheduler(app.log);
  const scheduleService = new ScheduleService(app.prisma, executionService, scheduler, auditService, timeZone, wakeService);
  // Runs waiting for an agent try again as soon as one may take them.
  const retryWaitingRuns = () => void scheduleService.agentAvailable().catch((error: unknown) => app.log.error({ err: error }, 'Retrying runs waiting for an agent failed'));
  agentService.onAvailable(retryWaitingRuns);
  executionService.onFinished(retryWaitingRuns);
  await app.register(scheduleRoutes, { prefix: '/api', scheduleService });
  const performanceService = new PerformanceService(app.prisma, auditService, settingsService);
  // Runs of tasks with measurement on become performance records when they finish.
  executionService.onFinished((execution) => void performanceService.recordRun(execution).catch((error: unknown) => app.log.error({ err: error }, 'Recording run performance failed')));
  await app.register(performanceRoutes, { prefix: '/api', performanceService });
  const humanTaskService = new HumanTaskService(app.prisma, hub, auditService);
  // Tasks a run asked for and waited on go away when the run ends.
  executionService.onFinished((execution) => void humanTaskService.onExecutionFinished(execution.id).catch((error: unknown) => app.log.error({ err: error }, 'Closing the human tasks of a run failed')));
  await app.register(humanTaskRoutes, { prefix: '/api', humanTaskService });
  const queueService = new QueueService(app.prisma, auditService);
  // Items a run was processing when it ended go back to their queue; queue triggers then start the next run.
  const checkQueueTriggers = () => triggerService.checkQueueTriggers().catch((error: unknown) => app.log.error({ err: error }, 'Checking queue triggers failed'));
  executionService.onFinished(
    (execution) =>
      void queueService
        .releaseItems(execution.id)
        .catch((error: unknown) => app.log.error({ err: error }, 'Releasing work items failed'))
        .then(checkQueueTriggers),
  );
  agentService.onAvailable(() => void checkQueueTriggers());
  queueService.onItemsAvailable((queueId) => void triggerService.queueItemsAvailable(queueId).catch((error: unknown) => app.log.error({ err: error }, 'Checking queue triggers failed')));
  await app.register(queueRoutes, { prefix: '/api', queueService });
  const healthService = new HealthService(app.prisma, scheduler, hub, options.scheduler !== false);
  await app.register(systemRoutes, { prefix: '/api/system', healthService });
  // Runs past their task's run time limit are stopped; runs far longer than usual are emailed.
  const runWatchService = new RunWatchService(app.prisma, executionService, queueService, settingsService, mailService, app.log);
  executionService.onFinished((execution) => runWatchService.onExecutionFinished(execution));
  app.addHook('onClose', async () => {
    runWatchService.stop();
    maintenanceService.stop();
    selectorHealthService.stop();
    healthService.stop();
    triggerService.stop();
    await scheduler.close();
  });

  const captureService = new CaptureService(app.prisma, hub);
  await app.register(captureRoutes, { prefix: '/api', captureService });
  const aiTaskService = new AiTaskService(aiClient, auditService);
  const aiExploreService = new AiExploreService(app.prisma, hub, captureService, aiClient, auditService, app.log, settingsService);
  await app.register(aiRoutes, { prefix: '/api', aiTaskService, aiExploreService });
  const taskDocumentationService = new TaskDocumentationService(app.prisma, aiClient, settingsService, auditService);
  await app.register(taskDocumentationRoutes, { prefix: '/api', taskDocumentationService });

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
      queueService,
      performanceService,
      healingService,
      selectorHealthService,
      aiCommandService,
      mailService,
      triggerService,
      humanTaskService,
      auditService,
      accessService,
    });
    if (!env.AGENT_REGISTRATION_TOKEN) app.log.warn('AGENT_REGISTRATION_TOKEN is not set: agents cannot connect');
  }
  if (options.scheduler !== false) {
    maintenanceService.start();
    selectorHealthService.start();
    runWatchService.start(options.runWatchMs);
    triggerService.start(options.triggerRetryMs, (error) => app.log.error({ err: error }, 'Retrying queued trigger events failed'));
    await scheduler.start(() => scheduleService.processDue());
  }

  return app;
}
