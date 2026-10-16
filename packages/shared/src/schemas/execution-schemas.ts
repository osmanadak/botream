import { z } from 'zod';
import { commandSchema } from './command-schemas.js';
import { executionGlobalValueSchema } from './global-value-schemas.js';
import { failureAnalysisSchema, HEALING_POLICIES } from './healing-schemas.js';
import { TASK_WORKSPACES } from './task-schemas.js';

// ─── Real-time events ─────────────────────────────────────────────────

/** Socket.io namespace agents connect to (auth: registration token + machine key). */
export const AGENT_NAMESPACE = '/agents';
/** Socket.io namespace the web UI connects to (auth: access token). */
export const MONITOR_NAMESPACE = '/monitor';

export const AGENT_EVENTS = {
  /** Agent → server, every 30 s: status and machine info. */
  heartbeat: 'agent:heartbeat',
  /** Server → agent: run a task (ack: accepted or not). */
  execute: 'task:execute',
  /** Server → agent: stop a running execution. */
  cancel: 'task:cancel',
  /** Agent → server: the execution started. */
  status: 'task:status',
  /** Agent → server: a batch of log entries. */
  log: 'task:log',
  /** Agent → server: the execution finished (Completed, Failed or Cancelled). */
  complete: 'task:complete',
  /** Server → agent: the agent's approval status (on connect and whenever an administrator changes it). */
  approval: 'agent:approval',
  /** Server → agent: a debug action (continue, step…) and/or new breakpoints for a debug run (ack: accepted or not). */
  debug: 'task:debug',
  /** Agent → server: a debug run stopped (with the variables) or goes on. */
  debugState: 'task:debug:state',
  /** Server → agent: pause a running execution before its next command (ack: accepted or not). */
  pause: 'task:pause',
  /** Server → agent: resume a paused execution (ack: accepted or not). */
  resume: 'task:resume',
  /** Agent → server: the execution was paused (by pausetask, on the agent or from the web app) or goes on. */
  paused: 'task:paused',
  /** Agent → server: stoptask/pausetask/resumetask --name: control the runs of another task (ack: { ok, count } or { ok: false, reason }). */
  control: 'task:control',
  /** Server → agent: send Wake-on-LAN packets to sleeping machines of its network ({ targets }; ack: { ok, sent }). */
  wake: 'agent:wake',
} as const;

export const MONITOR_EVENTS = {
  /** Client → server: receive live updates of one execution (ack: ok or error). */
  subscribe: 'execution:subscribe',
  unsubscribe: 'execution:unsubscribe',
  /** Server → client: new log entries of a subscribed execution. */
  log: 'execution:log',
  /** Server → client: the execution changed status. */
  status: 'execution:status',
  /** Server → client: an agent came online, went offline or changed status. */
  agents: 'agents:changed',
  /** Server → client: some execution started, changed status or finished (refresh lists and metrics). */
  executions: 'executions:changed',
  /** Server → client: a subscribed debug run stopped or goes on (sent on subscribe too, while stopped). */
  debug: 'execution:debug',
  /** Client → server: control a debug run (ack: { ok, message? }). */
  debugCommand: 'execution:debug:command',
  /** Server → client: a human task was created, completed or went away (refresh the Inbox). */
  humanTasks: 'humantasks:changed',
} as const;

// ─── Agents ───────────────────────────────────────────────────────────

export const AGENT_STATUSES = ['Online', 'Offline', 'Busy', 'Error'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/**
 * How an agent was installed. robot: an unattended robot machine (takes a Runner license seat, runs
 * schedules, triggers and queues). workstation: a developer's machine (no seat; only manual runs by
 * users who edit tasks). unknown: an agent too old to say, treated as a robot.
 */
export const AGENT_MODES = ['robot', 'workstation', 'unknown'] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export function agentModeOf(unattended: boolean | null): AgentMode {
  return unattended === null ? 'unknown' : unattended ? 'robot' : 'workstation';
}

/** Whether runs nobody starts by hand (schedules, triggers, queues, retries) may go to an agent of this mode. */
export function runsUnattended(mode: AgentMode): boolean {
  return mode !== 'workstation';
}

export const agentDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  machineName: z.string().nullable(),
  ipAddress: z.string().nullable(),
  osVersion: z.string().nullable(),
  agentVersion: z.string().nullable(),
  status: z.enum(AGENT_STATUSES),
  lastHeartbeatAt: z.string().nullable(),
  /** Only Approved agents run tasks (see the agents.requireApproval setting). */
  approvalStatus: z.enum(['Pending', 'Approved', 'Rejected']),
  /** What the agent is running right now. */
  currentExecution: z.object({ id: z.string(), taskName: z.string(), startedAt: z.string().nullable() }).nullable(),
  /** The agent reported its network cards, so its machine can be woken with Wake-on-LAN. */
  canWake: z.boolean(),
  mode: z.enum(AGENT_MODES),
  /** Workstations: the person it belongs to (only they and agent managers run tasks and capture on it). */
  owner: z.object({ id: z.number().int(), username: z.string() }).nullable(),
  /** Robots: people who edit tasks may capture elements on it (agent managers always may). */
  allowCapture: z.boolean(),
  /**
   * The agent's identity: `secured` it proves itself with its own secret; `pending` it supports one
   * and gets it when it next connects; `legacy` it is too old for one (anyone with its token and
   * machine key can stand in for it — update it).
   */
  identity: z.enum(['secured', 'pending', 'legacy']),
});
export type AgentDto = z.infer<typeof agentDtoSchema>;
export const agentListSchema = z.array(agentDtoSchema);

/** `PUT /api/agents/:id/access`: who may use the agent by hand (agent managers). */
export const updateAgentAccessSchema = z.object({
  ownerUserId: z.number().int().positive().nullable().optional(),
  allowCapture: z.boolean().optional(),
});
export type UpdateAgentAccessRequest = z.infer<typeof updateAgentAccessSchema>;

// ─── Agent identity ───────────────────────────────────────────────────
// Every agent proves itself with its own secret besides the shared registration token and its
// machine key (both readable on the agent machine). The server issues the secret on the first
// connection of an agent that announces AGENT_SECRET_CAPABILITY and has none yet (trust on first
// use): `agent:secret { secret }`, acknowledged once stored. From then on the handshake must carry
// it as `agentSecret`; "Reset identity" on the Agents page clears it, so the next connection
// gets a new one.

/** Capability of agents that keep their own secret. */
export const AGENT_SECRET_CAPABILITY = 'agent-secret';
/** Server → agent: the agent's new secret `{ secret }` (64 hex characters); ack `{ stored: true }`. */
export const AGENT_SECRET_EVENT = 'agent:secret';
/** Handshake auth field carrying the secret. */
export const AGENT_SECRET_FIELD = 'agentSecret';

/**
 * A wired network card of an agent machine: its MAC address and the broadcast address of its
 * IPv4 network. A Wake-on-LAN packet sent to that broadcast address wakes the machine.
 */
export const wakeTargetSchema = z.object({
  mac: z
    .string()
    .trim()
    .regex(/^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$/, 'Invalid MAC address')
    .transform((mac) => mac.toUpperCase().replaceAll('-', ':')),
  broadcast: z.ipv4(),
});
export type WakeTarget = z.infer<typeof wakeTargetSchema>;

/** Server → agent: send Wake-on-LAN packets for these cards. */
export const agentWakePayloadSchema = z.object({ targets: z.array(wakeTargetSchema).min(1).max(64) });
export type AgentWakePayload = z.infer<typeof agentWakePayloadSchema>;

/** The usable cards of a handshake's `wake` list (at most 16, each MAC once). */
export function wakeTargetsOf(value: unknown): WakeTarget[] {
  if (!Array.isArray(value)) return [];
  const targets = new Map<string, WakeTarget>();
  for (const entry of value) {
    const parsed = wakeTargetSchema.safeParse(entry);
    if (parsed.success && !targets.has(parsed.data.mac) && targets.size < 16) targets.set(parsed.data.mac, parsed.data);
  }
  return [...targets.values()];
}

/** Handshake `auth` payload of an agent connection. */
export const agentHandshakeSchema = z.object({
  /**
   * The shared AGENT_REGISTRATION_TOKEN. Agents drop it once the server issued them their own
   * secret (it is readable by others on the agent machine); then the secret alone proves the agent.
   */
  token: z.preprocess((value) => (value === '' ? undefined : value), z.string().min(1).optional()),
  machineKey: z.string().min(16).max(255),
  name: z.string().trim().min(1).max(100),
  machineName: z.string().max(255).optional(),
  osVersion: z.string().max(100).optional(),
  agentVersion: z.string().max(50).optional(),
  /** Protocol features the agent understands, e.g. `enclosed-variables` ($name$ references). */
  capabilities: z.array(z.string().max(100)).max(100).optional(),
  /**
   * The machine's wired network cards, for Wake-on-LAN (older agents send none). Read with
   * {@link wakeTargetsOf}: a card the server cannot use never refuses the connection.
   */
  wake: z.unknown().optional(),
  /**
   * How the agent was installed: an unattended robot (true) or a workstation (false). Older agents
   * send nothing and are treated as robots: only robots take a Runner license seat and only robots
   * run schedules, triggers and queues.
   */
  unattended: z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean()).optional(),
  /** The agent's own secret (see AGENT_SECRET_EVENT); absent until it was issued one. */
  [AGENT_SECRET_FIELD]: z.string().max(200).optional(),
});
export type AgentHandshake = z.infer<typeof agentHandshakeSchema>;

export const agentHeartbeatSchema = z.object({
  runningExecutions: z.number().int().nonnegative().default(0),
});

// ─── Executions ───────────────────────────────────────────────────────

export const EXECUTION_STATUSES = ['Pending', 'Running', 'Completed', 'Failed', 'Cancelled'] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];
export const FINISHED_EXECUTION_STATUSES: readonly ExecutionStatus[] = ['Completed', 'Failed', 'Cancelled'];

export const LOG_ENTRY_LEVELS = ['Debug', 'Info', 'Warning', 'Error'] as const;

/** Input values are sent as text or JSON values; the agent converts them to the declared type. */
const inputValuesSchema = z.record(z.string(), z.unknown());

// ─── Debugging ────────────────────────────────────────────────────────

export const DEBUG_ACTIONS = ['continue', 'stepOver', 'stepInto', 'stepOut', 'pause'] as const;
export type DebugAction = (typeof DEBUG_ACTIONS)[number];

export const DEBUG_STOP_REASONS = ['breakpoint', 'step', 'pause', 'error'] as const;
export type DebugStopReason = (typeof DEBUG_STOP_REASONS)[number];

/** Command ids the run stops before. */
const breakpointsSchema = z.array(z.string().min(1).max(100)).max(5000);

export const debugOptionsSchema = z.object({
  breakpoints: breakpointsSchema.default([]),
  /** Stop at an error no catch handles, before the run fails (to inspect the variables). */
  pauseOnError: z.boolean().default(true),
});
export type DebugOptions = z.input<typeof debugOptionsSchema>;

/** A debug run stopped before a command, or goes on. Agent → server → IDE. */
export const debugStateSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  state: z.enum(['Paused', 'Running']),
  reason: z.enum(DEBUG_STOP_REASONS).optional(),
  /** The command the run stopped before (for an error: the one that failed). */
  commandId: z.string().optional(),
  line: z.number().int().nullable().optional(),
  commandType: z.string().max(100).optional(),
  error: z.string().max(10_000).nullable().optional(),
  /** Every variable of the task (secrets masked, long values cut). */
  variables: z.record(z.string(), z.unknown()).optional(),
});
export type DebugState = z.infer<typeof debugStateSchema>;

/** IDE → server: an action, new breakpoints, or both. */
export const debugCommandSchema = z
  .object({
    executionId: z.string().regex(/^\d+$/),
    action: z.enum(DEBUG_ACTIONS).optional(),
    breakpoints: breakpointsSchema.optional(),
    /**
     * Runs these commands in the stopped run, with its variables, browsers and windows (the
     * editor's "Run this block now"); the run stays stopped. The answer says whether they went through.
     */
    run: z.object({ commands: z.array(commandSchema).min(1).max(500) }).optional(),
  })
  .refine((command) => command.action !== undefined || command.breakpoints !== undefined || command.run !== undefined, 'Give an action, breakpoints or commands to run');
export type DebugCommand = z.infer<typeof debugCommandSchema>;

export const startExecutionRequestSchema = z.object({
  taskId: z.number().int().positive(),
  /** Omitted: the first online agent that is not busy. */
  agentId: z.number().int().positive().optional(),
  inputs: inputValuesSchema.default({}),
  /** Run under the debugger (Admins and Developers): stop at breakpoints, step, inspect variables. */
  debug: debugOptionsSchema.optional(),
  /**
   * Run from here: the id of a main-level command (or step) to start at. The commands before it
   * are skipped, except input/output and typed set declarations.
   */
  startAt: z.string().min(1).max(100).optional(),
  /**
   * Public (default): the task's pushed version. Local (Admins and Developers): the user's own copy,
   * with the tasks it calls taken from the user's local copies where there are any.
   */
  workspace: z.enum(TASK_WORKSPACES).default('public'),
});
export type StartExecutionRequest = z.input<typeof startExecutionRequestSchema>;

export const listExecutionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  taskId: z.coerce.number().int().positive().optional(),
  agentId: z.coerce.number().int().positive().optional(),
  scheduleId: z.coerce.number().int().positive().optional(),
  status: z.enum(EXECUTION_STATUSES).optional(),
  /** Matches the task name. */
  search: z.string().trim().max(100).optional(),
});
export type ListExecutionsQuery = z.input<typeof listExecutionsQuerySchema>;

export const executionDtoSchema = z.object({
  /** BigInt in the database, so a string on the wire. */
  id: z.string(),
  taskId: z.number().int(),
  taskName: z.string(),
  /** Public version that ran; null for a run of a local copy never pushed. */
  versionNumber: z.number().int().nullable(),
  /** A run of the user's local copy (from the editor) rather than a public version. */
  local: z.boolean(),
  agentId: z.number().int(),
  agentName: z.string(),
  status: z.enum(EXECUTION_STATUSES),
  inputs: inputValuesSchema,
  outputs: inputValuesSchema.nullable(),
  errorMessage: z.string().nullable(),
  /** A failed run with details kept (line, variables, screen picture): see `GET /executions/:id/failure`. */
  hasFailureDetails: z.boolean(),
  triggeredBy: z.string().nullable(),
  /** Set when a schedule started the run. */
  scheduleId: z.number().int().nullable(),
  scheduleName: z.string().nullable(),
  /** Set when an event trigger started the run. */
  triggerId: z.number().int().nullable(),
  triggerName: z.string().nullable(),
  createdAt: z.string(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  /** A running execution that waits to be resumed (pausetask, the agent's progress window or the web app). */
  paused: z.boolean(),
  /** Why it waits (the pausetask message), when given. */
  pauseMessage: z.string().nullable(),
});
export type ExecutionDto = z.infer<typeof executionDtoSchema>;
export const executionListSchema = z.array(executionDtoSchema);
export const paginatedExecutionsSchema = z.object({
  items: z.array(executionDtoSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type PaginatedExecutions = z.infer<typeof paginatedExecutionsSchema>;

export const executionLogDtoSchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  level: z.enum(LOG_ENTRY_LEVELS),
  message: z.string(),
  lineNumber: z.number().int().nullable(),
  commandType: z.string().nullable(),
});
export type ExecutionLogDto = z.infer<typeof executionLogDtoSchema>;
export const executionLogListSchema = z.array(executionLogDtoSchema);

// ─── Agent protocol payloads ──────────────────────────────────────────

/** `task:execute`: the task plus every task it calls through runtask. */
export const executeTaskPayloadSchema = z.object({
  executionId: z.string(),
  taskName: z.string(),
  commands: z.array(commandSchema),
  inputs: inputValuesSchema,
  /** Called tasks; healingMode is the called task's own self-healing policy (absent: the run's). */
  tasks: z.array(z.object({ name: z.string(), commands: z.array(commandSchema), healingMode: z.enum(HEALING_POLICIES).optional() })),
  /**
   * 2: variables are written `$name$`. Absent (older servers, or agents without the
   * `enclosed-variables` capability): the open `$name` form.
   */
  variableSyntax: z.number().int().optional(),
  /** The pictures `image --image:<id>` commands look for (marked in the editor), base64; older agents ignore them. */
  images: z.array(z.object({ id: z.string(), contentType: z.string(), data: z.string() })).optional(),
  /** The global values ($Global.Name$) when the run starts; older agents ignore them. */
  globals: z.array(executionGlobalValueSchema).optional(),
  /** Present for a debug run; older agents ignore it and simply run the task. */
  debug: z.object({ breakpoints: z.array(z.string()), pauseOnError: z.boolean() }).optional(),
  /**
   * Self-healing of elements that are not found (absent: the agent's default, on at 90 %).
   * enabled is for agents before task policies (true only in auto mode); newer agents use mode.
   */
  healing: z
    .object({
      enabled: z.boolean(),
      threshold: z.number().min(0).max(100),
      mode: z.enum(HEALING_POLICIES).optional(),
      protectRiskyClicks: z.boolean().optional(),
    })
    .optional(),
});
export type ExecuteTaskPayload = z.infer<typeof executeTaskPayloadSchema>;

export const agentStatusPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  status: z.literal('Running'),
});

export const agentPausedPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  paused: z.boolean(),
  message: z.string().max(2000).nullable().optional(),
});
export type AgentPausedPayload = z.infer<typeof agentPausedPayloadSchema>;

export const TASK_CONTROL_ACTIONS = ['stop', 'pause', 'resume'] as const;
export type TaskControlAction = (typeof TASK_CONTROL_ACTIONS)[number];

/** stoptask/pausetask/resumetask --name: the running execution asks the server to control another task's runs. */
export const agentTaskControlPayloadSchema = z.object({
  /** The execution that runs the command (its own runs are left alone). */
  executionId: z.string().regex(/^\d+$/),
  action: z.enum(TASK_CONTROL_ACTIONS),
  /** The task: its name, or folder path when several folders have a task of that name. */
  task: z.string().min(1).max(500),
  message: z.string().max(2000).optional(),
});
export type AgentTaskControlPayload = z.infer<typeof agentTaskControlPayloadSchema>;

export const agentLogPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  entries: z
    .array(
      z.object({
        timestamp: z.string(),
        level: z.enum(LOG_ENTRY_LEVELS),
        message: z.string().max(10_000),
        line: z.number().int().nullable().optional(),
        commandType: z.string().max(100).nullable().optional(),
      }),
    )
    .max(500),
});
export type AgentLogPayload = z.infer<typeof agentLogPayloadSchema>;

/** The screen when the task failed, as the agent sends it (JPEG at most 1600 px wide). */
export const failureScreenshotSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  /** Base64 of the image bytes. */
  data: z.string().max(8_000_000),
});

export const agentCompletePayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  status: z.enum(['Completed', 'Failed', 'Cancelled']),
  outputs: inputValuesSchema.nullable().optional(),
  error: z
    .object({
      message: z.string(),
      line: z.number().int().nullable().optional(),
      commandType: z.string().nullable().optional(),
      /** Business: a rule of the process (thrown by the task); System: the application, network or data failed. Older agents send none. */
      type: z.enum(['Business', 'System']).nullable().optional(),
      /** The task's variables at the failure (secrets masked, long values cut); agents from before the snapshot send none. */
      variables: z.record(z.string(), z.unknown()).nullable().optional(),
      screenshot: failureScreenshotSchema.nullable().optional(),
    })
    .nullable()
    .optional(),
});
export type AgentCompletePayload = z.infer<typeof agentCompletePayloadSchema>;

/** Why a run failed, for the execution page: where, with which values, and what the screen showed. */
export const executionFailureDtoSchema = z.object({
  line: z.number().int().nullable(),
  commandType: z.string().nullable(),
  /** Business (a rule of the process, thrown by the task) or System (technical); null when unknown. */
  errorType: z.enum(['Business', 'System']).nullable(),
  variables: z.record(z.string(), z.unknown()).nullable(),
  /** Size of the screen picture (`GET /executions/:id/failure/screenshot`), null without one. */
  screenshot: z.object({ width: z.number().int(), height: z.number().int() }).nullable(),
  /** The AI's explanation of the failure, once someone asked for it. */
  analysis: failureAnalysisSchema.nullable(),
});
export type ExecutionFailureDto = z.infer<typeof executionFailureDtoSchema>;

// ─── Dashboard ────────────────────────────────────────────────────────

export const dashboardQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
});

export const dashboardStatsSchema = z.object({
  days: z.number().int(),
  agents: z.object({ total: z.number().int(), online: z.number().int(), busy: z.number().int(), offline: z.number().int() }),
  running: z.number().int(),
  pending: z.number().int(),
  /** Finished runs in the last 24 hours. */
  last24h: z.object({ total: z.number().int(), completed: z.number().int(), failed: z.number().int(), cancelled: z.number().int() }),
  /** Share of completed runs among finished runs in the period (null without runs). */
  successRate: z.number().nullable(),
  averageDurationMs: z.number().nullable(),
  daily: z.array(
    z.object({
      date: z.string(),
      completed: z.number().int(),
      failed: z.number().int(),
      cancelled: z.number().int(),
      /** Average duration of the completed runs of that day; null without any (older servers omit it). */
      averageDurationMs: z.number().nullable().optional(),
    }),
  ),
  topFailures: z.array(z.object({ taskId: z.number().int(), taskName: z.string(), failures: z.number().int() })),
  schedules: z.object({ active: z.number().int(), nextRunAt: z.string().nullable() }),
});
export type DashboardStats = z.infer<typeof dashboardStatsSchema>;