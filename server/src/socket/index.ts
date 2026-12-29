import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import {
  AGENT_EVENTS,
  AGENT_NAMESPACE,
  MONITOR_EVENTS,
  MONITOR_NAMESPACE,
  agentCompletePayloadSchema,
  agentHandshakeSchema,
  agentHeartbeatSchema,
  agentLogPayloadSchema,
  agentPausedPayloadSchema,
  agentStatusPayloadSchema,
  agentTaskControlPayloadSchema,
  CAPTURE_EVENTS,
  CREDENTIAL_EVENTS,
  credentialRequestPayloadSchema,
  debugCommandSchema,
  debugStateSchema,
  QUEUE_EVENTS,
  queueRequestPayloadSchema,
  PERFORMANCE_EVENTS,
  agentPerformancePayloadSchema,
  HEALING_EVENTS,
  AI_COMMAND_EVENTS,
  aiCommandRequestSchema,
  SERVER_MAIL_EVENTS,
  serverMailRequestSchema,
  ELEMENT_EVENTS,
  agentElementHealthPayloadSchema,
  agentHealingPayloadSchema,
  webCaptureResultPayloadSchema,
  desktopCaptureResultPayloadSchema,
  regionCaptureResultPayloadSchema,
  TRIGGER_EVENTS,
  HUMAN_TASK_EVENTS,
  humanTaskRequestPayloadSchema,
  triggerFirePayloadSchema,
  triggerProblemPayloadSchema,
} from '@botream/shared';
import type { ZodType } from 'zod';
import { AUDIT_ACTIONS, type AuditService } from '../services/audit-service.js';
import type { AgentService } from '../services/agent-service.js';
import type { CaptureService } from '../services/capture-service.js';
import type { ExecutionService } from '../services/execution-service.js';
import type { PerformanceService } from '../services/performance-service.js';
import type { HealingService } from '../services/healing-service.js';
import type { SelectorHealthService } from '../services/selector-health-service.js';
import type { AiCommandService } from '../services/ai-command-service.js';
import type { MailService } from '../services/mail-service.js';
import type { QueueService } from '../services/queue-service.js';
import type { TriggerService } from '../services/trigger-service.js';
import type { HumanTaskService } from '../services/human-task-service.js';
import type { VaultService } from '../services/vault-service.js';
import { secretsMatch } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { verifyAccessToken, type AuthUser, type TokenUser } from '../utils/jwt.js';
import { can, type AccessService } from '../services/access-service.js';
import { executionIdOfRoom, executionRoom, type RealtimeHub } from './realtime-hub.js';

export interface SocketOptions {
  corsOrigins: string[];
  accessSecret: string;
  agentRegistrationToken: string | undefined;
  hub: RealtimeHub;
  agentService: AgentService;
  executionService: ExecutionService;
  captureService: CaptureService;
  vaultService: VaultService;
  queueService: QueueService;
  performanceService: PerformanceService;
  healingService: HealingService;
  selectorHealthService: SelectorHealthService;
  aiCommandService: AiCommandService;
  mailService: MailService;
  triggerService: TriggerService;
  humanTaskService: HumanTaskService;
  auditService: AuditService;
  accessService: AccessService;
}

/** A connection must pass its namespace's sign-in within this time. */
const PRE_AUTH_TIMEOUT_MS = 10_000;
/** Open connections from one address (browsers behind one proxy share it; agents use one each). */
const MAX_CONNECTIONS_PER_ADDRESS = 200;
/** Live-log watchers are checked again this often (roles changed, user deactivated). */
const MONITOR_RECHECK_MS = 60_000;

/**
 * Socket.io on the Fastify HTTP server: `/agents` for agents (registration token + machine
 * key) and `/monitor` for the web UI (access token). Closed together with Fastify.
 */
export function attachSocketServer(app: FastifyInstance, options: SocketOptions): Server {
  // Connections that have not signed in yet: a client that does not join a namespace in time is
  // dropped, and one address may hold only so many connections, so large messages sent before
  // the handshake is checked cannot pile up in memory.
  const openByAddress = new Map<string, number>();
  const io = new Server(app.server, {
    cors: { origin: options.corsOrigins, credentials: true },
    // Log batches and task payloads can be larger than the 1 MB default.
    // A human task's file (10 MB) travels base64 encoded.
    maxHttpBufferSize: 16 * 1024 * 1024,
    connectTimeout: PRE_AUTH_TIMEOUT_MS,
    allowRequest: (request, callback) => {
      const address = request.socket.remoteAddress ?? 'unknown';
      callback(null, (openByAddress.get(address) ?? 0) < MAX_CONNECTIONS_PER_ADDRESS);
    },
  });
  io.engine.on('connection', (raw: { request: { socket: { remoteAddress?: string } }; once(event: 'close', listener: () => void): void }) => {
    const address = raw.request.socket.remoteAddress ?? 'unknown';
    openByAddress.set(address, (openByAddress.get(address) ?? 0) + 1);
    raw.once('close', () => {
      const left = (openByAddress.get(address) ?? 1) - 1;
      if (left <= 0) openByAddress.delete(address);
      else openByAddress.set(address, left);
    });
  });
  const agents = io.of(AGENT_NAMESPACE);
  const monitor = io.of(MONITOR_NAMESPACE);
  options.hub.attach(agents, monitor);

  registerAgentNamespace(app, agents, options);
  const stopMonitor = registerMonitorNamespace(monitor, options.accessSecret, options.executionService, options.accessService);
  app.addHook('onClose', async () => {
    stopMonitor();
    await io.close();
  });
  return io;
}

function registerAgentNamespace(app: FastifyInstance, agents: ReturnType<Server['of']>, options: SocketOptions): void {
  const { hub, agentService, executionService, captureService, vaultService, queueService, performanceService, healingService, selectorHealthService, aiCommandService, triggerService, humanTaskService, mailService } = options;

  agents.use((socket, next) => {
    void (async () => {
      const handshake = agentHandshakeSchema.safeParse(socket.handshake.auth);
      const expected = options.agentRegistrationToken;
      if (!expected) return next(new Error('Agent connections are disabled on this server (AGENT_REGISTRATION_TOKEN is not set)'));
      // The token, or (agents that dropped it) the agent's own secret, checked when it registers.
      const tokenVerified = handshake.success && handshake.data.token !== undefined && secretsMatch(expected, handshake.data.token);
      const secretOnly = handshake.success && handshake.data.token === undefined && handshake.data.agentSecret !== undefined;
      if (!handshake.success || (!tokenVerified && !secretOnly)) {
        await options.auditService.record({
          userId: null,
          action: AUDIT_ACTIONS.agentConnectRejected,
          entityType: 'Agent',
          details: { reason: handshake.success ? 'invalid token' : 'invalid handshake', name: handshake.success ? handshake.data.name : null },
          ipAddress: socket.handshake.address,
        });
        return next(new Error('Invalid agent credentials'));
      }
      try {
        const agent = await agentService.register(handshake.data, socket.handshake.address, tokenVerified);
        socket.data.agentId = agent.id;
        socket.data.agentName = agent.name;
        socket.data.approvalStatus = agent.approvalStatus;
        socket.data.capabilities = handshake.data.capabilities ?? [];
        next();
      } catch (error) {
        next(new Error(error instanceof AppError ? error.message : 'Agent registration failed'));
      }
    })();
  });

  agents.on('connection', (socket) => {
    const agentId = socket.data.agentId as number;
    const log = app.log.child({ agentId, agentName: socket.data.agentName as string });
    const previous = hub.addAgent(agentId, socket);
    previous?.disconnect(true);
    log.info('Agent connected');
    hub.notifyAgentsChanged();
    // Unapproved agents stay connected (so administrators see them) and are told why no task comes.
    socket.emit(AGENT_EVENTS.approval, { status: socket.data.approvalStatus as string });
    if (socket.data.approvalStatus === 'Approved') agentService.notifyAvailable(agentId);
    // Agents that keep their own secret get one on their first connection (trust on first use).
    void agentService.issueSecret(agentId, socket.handshake.address).catch((error: unknown) => log.error({ err: error }, 'Issuing the agent its secret failed'));

    /** Validates an agent message and runs its handler; bad messages are logged, never thrown. */
    const on = <T>(event: string, schema: ZodType<T>, handler: (payload: T) => Promise<void>) => {
      socket.on(event, (raw: unknown, ack?: (reply: unknown) => void) => {
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          log.warn({ event }, 'Ignored invalid agent message');
          ack?.({ ok: false });
          return;
        }
        handler(parsed.data).then(
          () => ack?.({ ok: true }),
          (error: unknown) => {
            log.error({ err: error, event }, 'Agent message handler failed');
            ack?.({ ok: false });
          },
        );
      });
    };

    on(AGENT_EVENTS.heartbeat, agentHeartbeatSchema, (payload) => agentService.heartbeat(agentId, payload.runningExecutions));
    on(AGENT_EVENTS.status, agentStatusPayloadSchema, async (payload) => {
      await executionService.markRunning(agentId, payload.executionId);
      await agentService.setStatus(agentId, 'Busy');
    });
    on(AGENT_EVENTS.log, agentLogPayloadSchema, (payload) => executionService.appendLogs(agentId, payload));
    on(AGENT_EVENTS.complete, agentCompletePayloadSchema, async (payload) => {
      await executionService.complete(agentId, payload);
      await agentService.setStatus(agentId, 'Online');
    });
    on(AGENT_EVENTS.debugState, debugStateSchema, (payload) => executionService.handleDebugState(agentId, payload));
    on(AGENT_EVENTS.paused, agentPausedPayloadSchema, (payload) => executionService.handlePaused(agentId, payload));
    // stoptask/pausetask/resumetask --name: how many runs were reached goes back in the acknowledgement.
    socket.on(AGENT_EVENTS.control, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = agentTaskControlPayloadSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: 'Invalid task control request' });
      executionService.controlTaskRuns(agentId, parsed.data, async (userId) => {
        const access = await options.accessService.of(userId);
        return access?.isActive ? access : null;
      }).then(
        (count) => ack({ ok: true, count }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The request failed' }),
      );
    });
    on(PERFORMANCE_EVENTS.report, agentPerformancePayloadSchema, (payload) => performanceService.recordLoopRounds(agentId, payload));
    on(HEALING_EVENTS.report, agentHealingPayloadSchema, (payload) => healingService.record(agentId, payload));
    on(ELEMENT_EVENTS.report, agentElementHealthPayloadSchema, (payload) => selectorHealthService.record(agentId, payload));

    on(CAPTURE_EVENTS.webResult, webCaptureResultPayloadSchema, async (payload) => captureService.handleResult('web', agentId, payload));
    on(CAPTURE_EVENTS.desktopResult, desktopCaptureResultPayloadSchema, async (payload) => captureService.handleResult('desktop', agentId, payload));
    on(CAPTURE_EVENTS.regionResult, regionCaptureResultPayloadSchema, async (payload) => captureService.handleResult('region', agentId, payload));

    // Queue operations of the running execution; the answer goes back in the acknowledgement.
    // The ai command: the model is called here, so its key never reaches the agent. Long requests (the model's timeout).
    socket.on(AI_COMMAND_EVENTS.request, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = aiCommandRequestSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: `Invalid ai request: ${parsed.error.issues[0]?.message ?? 'unknown problem'}` });
      aiCommandService.handle(agentId, parsed.data).then(
        (result) => ack({ ok: true, ...result }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The AI call failed' }),
      );
    });
    // mail --action:send without --smtp: sent here with the server's mail settings (the SMTP password stays here).
    socket.on(SERVER_MAIL_EVENTS.send, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = serverMailRequestSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: `Invalid mail: ${parsed.error.issues[0]?.message ?? 'unknown problem'}` });
      mailService.sendForAgent(agentId, parsed.data).then(
        (result) => ack({ ok: true, ...result }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The mail could not be sent' }),
      );
    });
    socket.on(QUEUE_EVENTS.request, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = queueRequestPayloadSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: 'Invalid queue request' });
      queueService.handleAgentRequest(agentId, parsed.data).then(
        (result) => ack({ ok: true, ...(result as object) }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The queue operation failed' }),
      );
    });

    // humantask: create a task for the Inbox, read or cancel it (the agent polls while it waits).
    socket.on(HUMAN_TASK_EVENTS.request, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = humanTaskRequestPayloadSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: `Invalid human task request: ${parsed.error.issues[0]?.message ?? 'unknown problem'}` });
      humanTaskService.handleAgentRequest(agentId, parsed.data).then(
        (result) => ack({ ok: true, ...result }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The human task request failed' }),
      );
    });

    // Secrets go back only in the acknowledgement of this socket (never broadcast, never logged).
    socket.on(CREDENTIAL_EVENTS.get, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const parsed = credentialRequestPayloadSchema.safeParse(raw);
      if (!parsed.success) return ack({ ok: false, reason: 'Invalid credential request' });
      vaultService.resolveForExecution(agentId, parsed.data).then(
        (secret) => ack({ ok: true, ...secret }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The credential could not be read' }),
      );
    });

    // The triggers this agent watches (an unapproved agent gets none until approved).
    void triggerService.syncAgent(agentId).catch((error: unknown) => log.error({ err: error }, 'Sending triggers to the agent failed'));
    socket.on(TRIGGER_EVENTS.fire, (raw: unknown, ack?: (reply: unknown) => void) => {
      const parsed = triggerFirePayloadSchema.safeParse(raw);
      if (!parsed.success) return ack?.({ ok: false, reason: 'Invalid trigger event' });
      triggerService.fireFromAgent(agentId, parsed.data.triggerId, parsed.data.data, parsed.data.eventId).then(
        (result) => ack?.({ ok: true, ...result }),
        (error: unknown) => ack?.({ ok: false, reason: error instanceof AppError ? error.message : 'The trigger could not start the task' }),
      );
    });
    socket.on(TRIGGER_EVENTS.credential, (raw: unknown, ack?: (reply: unknown) => void) => {
      if (!ack) return;
      const triggerId = (raw as { triggerId?: unknown } | null)?.triggerId;
      if (typeof triggerId !== 'number') return ack({ ok: false, reason: 'Invalid credential request' });
      triggerService.mailCredential(agentId, triggerId).then(
        (secret) => ack({ ok: true, ...secret }),
        (error: unknown) => ack({ ok: false, reason: error instanceof AppError ? error.message : 'The credential could not be read' }),
      );
    });
    on(TRIGGER_EVENTS.problem, triggerProblemPayloadSchema, (payload) => triggerService.reportProblem(agentId, payload.triggerId, payload.message));

    socket.on('disconnect', (reason) => {
      if (!hub.removeAgent(agentId, socket)) return; // replaced by a newer connection
      log.info({ reason }, 'Agent disconnected');
      void (async () => {
        await executionService.failActiveOnAgent(agentId, 'The agent disconnected during the execution');
        await agentService.setStatus(agentId, 'Offline');
      })().catch((error: unknown) => log.error({ err: error }, 'Agent disconnect cleanup failed'));
    });
  });
}

/** Returns a function that stops the namespace's timers. */
function registerMonitorNamespace(monitor: ReturnType<Server['of']>, accessSecret: string, executionService: ExecutionService, accessService: AccessService): () => void {
  /** The watching user with their current roles and permissions (changes apply without reconnecting). */
  const currentUser = async (socket: Socket): Promise<AuthUser> => {
    const access = await accessService.of((socket.data.user as TokenUser).id);
    if (!access?.isActive) throw AppError.unauthorized();
    return access;
  };

  monitor.use((socket, next) => {
    const token: unknown = socket.handshake.auth.token;
    const tokenUser = typeof token === 'string' ? verifyAccessToken(token, accessSecret) : null;
    if (!tokenUser) return next(new Error('Authentication required'));
    void accessService.of(tokenUser.id).then(
      (user) => {
        if (!user?.isActive) return next(new Error('Authentication required'));
        // Who may watch runs live: those who may run tasks or see every run.
        if (!can(user, 'tasks.run', 'executions.viewAll')) return next(new Error('You do not have permission to monitor executions'));
        socket.data.user = tokenUser satisfies TokenUser;
        next();
      },
      () => next(new Error('Authentication required')),
    );
  });

  // Watchers whose access changed (roles, deactivated) stop getting live logs of runs they may no longer see.
  const recheck = setInterval(() => {
    for (const socket of monitor.sockets.values()) {
      currentUser(socket).then(
        async (user) => {
          if (!can(user, 'tasks.run', 'executions.viewAll')) return void socket.disconnect(true);
          for (const room of [...socket.rooms]) {
            const executionId = executionIdOfRoom(room);
            if (executionId === null) continue;
            await executionService.getVisible(executionId, user).catch(() => {
              void socket.leave(room);
              executionService.unwatch(socket.id, executionId);
            });
          }
        },
        () => socket.disconnect(true),
      );
    }
  }, MONITOR_RECHECK_MS);
  recheck.unref();

  monitor.on('connection', (socket: Socket) => {
    socket.on(MONITOR_EVENTS.subscribe, (executionId: unknown, ack?: (reply: unknown) => void) => {
      if (typeof executionId !== 'string' || !/^\d+$/.test(executionId)) return ack?.({ ok: false });
      // Live logs follow the same visibility as the REST API.
      currentUser(socket).then((user) => executionService.getVisible(executionId, user)).then(
        () => {
          void socket.join(executionRoom(executionId));
          executionService.watch(executionId, socket.id);
          // A debug run that is already stopped: the new watcher sees where.
          const debugState = executionService.debugState(executionId);
          if (debugState) socket.emit(MONITOR_EVENTS.debug, debugState);
          ack?.({ ok: true });
        },
        () => ack?.({ ok: false }),
      );
    });
    socket.on(MONITOR_EVENTS.unsubscribe, (executionId: unknown) => {
      if (typeof executionId !== 'string') return;
      void socket.leave(executionRoom(executionId));
      executionService.unwatch(socket.id, executionId);
    });
    socket.on(MONITOR_EVENTS.debugCommand, (raw: unknown, ack?: (reply: unknown) => void) => {
      const parsed = debugCommandSchema.safeParse(raw);
      if (!parsed.success) return ack?.({ ok: false, message: 'Invalid debug command' });
      currentUser(socket).then((user) => executionService.sendDebugCommand(parsed.data, user)).then(
        (reply) => ack?.(reply),
        (error: unknown) => ack?.({ ok: false, message: error instanceof AppError ? error.message : 'The debug command failed' }),
      );
    });
    socket.on('disconnect', () => executionService.unwatch(socket.id));
  });
  return () => clearInterval(recheck);
}
