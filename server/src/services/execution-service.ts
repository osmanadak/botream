import {
  AGENT_EVENTS,
  downgradeCommandReferences,
  ENCLOSED_VARIABLES_CAPABILITY,
  ERROR_HANDLING_CAPABILITY,
  errorHandlingNeedingNewAgent,
  findReferences,
  FLOW_BLOCKS_CAPABILITY,
  flowFeatureNeedingNewAgent,
  FORMULAS_CAPABILITY,
  formulaNeedingNewAgent,
  withFormulas,
  WEB_EXTRACT_CAPABILITY,
  webExtractNeedingNewAgent,
  TABLE_OPERATIONS_CAPABILITY,
  tableOperationNeedingNewAgent,
  EXCEL_APP_CAPABILITY,
  excelAppNeedingNewAgent,
  DOCUMENTS_CAPABILITY,
  documentNeedingNewAgent,
  MAIL_LOGIN_CAPABILITY,
  mailLoginNeedingNewAgent,
  SERVER_MAIL_CAPABILITY,
  serverMailNeedingNewAgent,
  FILE_BASE64_CAPABILITY,
  fileBase64NeedingNewAgent,
  DESKTOP_TECHNOLOGY_CAPABILITY,
  desktopTechnologyNeedingNewAgent,
  MONITOR_EVENTS,
  resolveTaskReference,
  taskReferenceFor,
  type ReferenceTask,
  runFrom,
  SCREEN_CONDITIONS_CAPABILITY,
  screenConditionNeedingNewAgent,
  screenPictureOf,
  withScreenConditionCommands,
  VARIABLE_SYNTAX_VERSION,
  withCanonicalLineNumbers,
  withFallbackLocators,
  withVariableCommands,
  withSwitchAsIf,
  withMailLoopsAsRead,
  withTimesLoopsAsRange,
  withBrowserUiCapturesAsDesktop,
  withoutDisabled,
  withoutSteps,
  type AgentCompletePayload,
  type AgentPausedPayload,
  type AgentTaskControlPayload,
  type AgentLogPayload,
  type Command,
  type DebugCommand,
  type DebugOptions,
  type DebugState,
  type ExecuteTaskPayload,
  parseHealingPolicy,
  type HealingPolicy,
  type ExecutionDto,
  type ExecutionFailureDto,
  type ExecutionLogDto,
  type ExecutionStatus,
  type PaginatedExecutions,
  type TaskWorkspace,
  type listExecutionsQuerySchema,
} from '@task1/shared';
import type { z } from 'zod';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type { RealtimeHub } from '../socket/realtime-hub.js';
import { AppError } from '../utils/errors.js';
import { RUNNER_AGENT_WHERE } from '../licensing/license-service.js';
import type { AuthUser } from '../utils/jwt.js';
import { can } from './access-service.js';
import { agentUserOf, manualRunAgentsWhere, workstationRunRefusal, type AgentUser } from './agent-targets.js';
import { AUDIT_ACTIONS, type AuditService } from './audit-service.js';
import type { GlobalValueService } from './global-value-service.js';
import type { SettingsService } from './settings-service.js';
import { localCopyCommands, parseStoredCommands } from './task-service.js';

type ListExecutionsInput = z.output<typeof listExecutionsQuerySchema>;

const EXECUTION_INCLUDE = {
  task: { select: { name: true } },
  taskVersion: { select: { versionNumber: true } },
  agent: { select: { name: true } },
  triggeredBy: { select: { username: true } },
  schedule: { select: { name: true } },
  trigger: { select: { name: true } },
  // Only the key: the variables and the picture are loaded by `failure()`.
  failure: { select: { executionId: true } },
} satisfies Prisma.ExecutionInclude;

type ExecutionWithRelations = Prisma.ExecutionGetPayload<{ include: typeof EXECUTION_INCLUDE }>;

const ACTIVE_STATUSES: ExecutionStatus[] = ['Pending', 'Running'];
/** Log entries of a run are still taken this long after it finished (the agent's last batch). */
const LATE_LOG_GRACE_MS = 60_000;

/**
 * Who starts a run: a schedule or trigger ('unattended'), or a person by hand — one who edits
 * tasks ('botCreator', may use workstation agents to try tasks out) or anyone else ('user').
 */
type RunStarter = 'unattended' | 'botCreator' | 'user';

/** Why a workstation agent may not take a scheduled or triggered run. */
function workstationRefusal(name: string): AppError {
  // Not a 409: schedules and triggers wait for a busy agent, but a workstation never becomes one.
  return new AppError(422, 'WORKSTATION_AGENT', `'${name}' is a workstation agent: scheduled and triggered runs need an unattended robot agent (Runner license)`);
}

/** executions.viewAll sees every execution; everyone else only the runs they started. */
export function visibleTo(user: AuthUser): Prisma.ExecutionWhereInput {
  return can(user, 'executions.viewAll') ? {} : { triggeredById: user.id };
}

function parseJsonRecord(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toDto(execution: ExecutionWithRelations, pause?: PauseState): ExecutionDto {
  return {
    id: execution.id.toString(),
    taskId: execution.taskId,
    taskName: execution.task.name,
    versionNumber: execution.taskVersion?.versionNumber ?? null,
    local: execution.isLocal,
    agentId: execution.agentId,
    agentName: execution.agent.name,
    status: execution.status as ExecutionStatus,
    inputs: parseJsonRecord(execution.inputValuesJson) ?? {},
    outputs: parseJsonRecord(execution.outputValuesJson),
    errorMessage: execution.errorMessage,
    hasFailureDetails: execution.failure !== null,
    triggeredBy: execution.triggeredBy?.username ?? null,
    scheduleId: execution.scheduleId,
    scheduleName: execution.schedule?.name ?? null,
    triggerId: execution.triggerId,
    triggerName: execution.trigger?.name ?? null,
    createdAt: execution.createdAt.toISOString(),
    startedAt: execution.startedAt?.toISOString() ?? null,
    completedAt: execution.completedAt?.toISOString() ?? null,
    durationMs: execution.durationMs,
    paused: pause !== undefined && ACTIVE_STATUSES.includes(execution.status as ExecutionStatus),
    pauseMessage: pause?.message ?? null,
  };
}

/** A running execution that waits to be resumed. */
interface PauseState {
  message: string | null;
}

/**
 * Breakpoints of the editor mapped to what the agent runs: disabled commands are left out and
 * steps are flattened, so a breakpoint on a step moves to its first command.
 */
export function resolveBreakpoints(commands: readonly Command[], ids: readonly string[]): string[] {
  const wanted = new Set(ids);
  const resolved = new Set<string>();
  const firstRunnable = (list: readonly Command[]): string | undefined => {
    for (const command of list) {
      if (command.disabled) continue;
      if (command.type !== 'step') return command.id;
      const inner = firstRunnable(command.body ?? []);
      if (inner) return inner;
    }
    return undefined;
  };
  const visit = (list: readonly Command[]) => {
    for (const command of list) {
      if (command.disabled) continue; // nothing inside a disabled block runs
      if (wanted.has(command.id)) {
        const target = command.type === 'step' ? firstRunnable(command.body ?? []) : command.id;
        if (target) resolved.add(target);
      }
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) visit(clause.body);
    }
  };
  visit(commands);
  return [...resolved];
}

/** A run started with the debugger, while it is active. */
interface DebugSession {
  agentId: number;
  /** The task as stored (steps and disabled commands still in it): breakpoints changed during the run are mapped against it. */
  commands: readonly Command[];
  /** The last state the agent reported (sent to IDEs that subscribe later). */
  state: DebugState | null;
  /** Monitor sockets watching the run; when none is left the run is stopped after a while. */
  watchers: Set<string>;
  abandonTimer: NodeJS.Timeout | null;
}

/** How long a debug run may wait with no IDE watching it (closed tab, lost connection) before it is stopped. */
export const DEBUG_ABANDON_MS = 2 * 60 * 1000;


/** How long commands run in a stopped debug run may take (a page load, a long wait…). */
const DEBUG_RUN_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * The trees as the agent gets them for formulas: every node lists its formula params, and text
 * written with a leading `'=` loses the apostrophe (see withFormulas). Applied last, to what is sent.
 */
function withFormulasMarked(run: { commands: Command[]; tasks: ExecuteTaskPayload['tasks'] }): { commands: Command[]; tasks: ExecuteTaskPayload['tasks'] } {
  return { commands: withFormulas(run.commands), tasks: run.tasks.map((called) => ({ ...called, commands: withFormulas(called.commands) })) };
}

/**
 * Starts executions on agents and records what agents report back. Status transitions only move
 * forward (Pending → Running → finished), so late or duplicate agent messages are ignored.
 */
export class ExecutionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly hub: RealtimeHub,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly globalValues: GlobalValueService,
    /** Refuses runs once the license or the trial is over (every start goes through launch). */
    private readonly license?: { assertRunsAllowed(): Promise<void> },
  ) {}

  private readonly finishListeners: ((execution: ExecutionDto) => void)[] = [];
  private readonly debugSessions = new Map<string, DebugSession>();
  /** Paused runs, as the agents report them (a run is never paused across a server restart). */
  private readonly pausedRuns = new Map<string, PauseState>();
  /** Picking an agent and recording the run happen one start at a time, so two starts never pick the same free agent. */
  private agentClaims: Promise<unknown> = Promise.resolve();
  /** Runs stopped for going past their task's maximum run time, with the reason: the agent's "Cancelled" becomes this failure. */
  private readonly timedOut = new Map<string, string>();

  /** Called after every execution reaches a final status (notifications, metrics). */
  onFinished(listener: (execution: ExecutionDto) => void): void {
    this.finishListeners.push(listener);
  }

  async start(
    taskId: number,
    agentId: number | undefined,
    inputs: Record<string, unknown>,
    actor: AuthUser,
    ipAddress: string,
    debug?: DebugOptions,
    startAt?: string,
    workspace: TaskWorkspace = 'public',
  ): Promise<ExecutionDto> {
    // Debugging shows every variable's value, so it needs its own permission.
    if (debug && !can(actor, 'tasks.debug')) throw AppError.forbidden('You do not have permission to debug tasks');
    if (workspace === 'local' && !can(actor, 'tasks.debug')) throw AppError.forbidden('You do not have permission to run local copies');
    return this.launch({
      taskId,
      agentId,
      agentGroupId: null,
      inputs,
      triggeredById: actor.id,
      scheduleId: null,
      ipAddress,
      debug,
      startAt,
      local: workspace === 'local',
      // Workstation agents run tasks by hand only for users who edit tasks (trying them out), and
      // only on their own workstation (agent managers on any).
      runner: can(actor, 'tasks.edit') ? 'botCreator' : 'user',
      person: agentUserOf(actor),
    });
  }

  /**
   * A run started by a schedule, on behalf of the user who created the schedule (their access
   * applies, e.g. to vaults).
   */
  async startForSchedule(schedule: { id: number; taskId: number; agentId: number | null; agentGroupId: number | null; inputs: Record<string, unknown>; createdById: number }): Promise<ExecutionDto> {
    return this.launch({
      taskId: schedule.taskId,
      agentId: schedule.agentId ?? undefined,
      agentGroupId: schedule.agentGroupId,
      inputs: schedule.inputs,
      triggeredById: schedule.createdById,
      scheduleId: schedule.id,
      ipAddress: null,
      runner: 'unattended',
    });
  }

  /** A run started by an event trigger, on behalf of the user who created the trigger. */
  async startForTrigger(trigger: { id: number; taskId: number; agentId: number | null; agentGroupId: number | null; inputs: Record<string, unknown>; createdById: number }): Promise<ExecutionDto> {
    return this.launch({
      taskId: trigger.taskId,
      agentId: trigger.agentId ?? undefined,
      agentGroupId: trigger.agentGroupId,
      inputs: trigger.inputs,
      triggeredById: trigger.createdById,
      scheduleId: null,
      triggerId: trigger.id,
      ipAddress: null,
      runner: 'unattended',
    });
  }

  /** True while an execution started by this schedule is pending or running. */
  async hasActiveRun(scheduleId: number): Promise<boolean> {
    return (await this.prisma.execution.count({ where: { scheduleId, status: { in: ACTIVE_STATUSES } } })) > 0;
  }

  private async launch(request: {
    taskId: number;
    agentId: number | undefined;
    agentGroupId: number | null;
    inputs: Record<string, unknown>;
    triggeredById: number;
    scheduleId: number | null;
    /** The event trigger that started the run. */
    triggerId?: number;
    ipAddress: string | null;
    debug?: DebugOptions;
    /** Run from here: main-level command (or step) to start at. */
    startAt?: string;
    /** Run the triggering user's local copy (and theirs of the tasks it calls) instead of the public versions. */
    local?: boolean;
    /** Who starts it, which decides the agents it may go to (see pickAgent). */
    runner: RunStarter;
    /** The person starting a run by hand (whose workstations it may use). */
    person?: AgentUser;
  }): Promise<ExecutionDto> {
    const { taskId, agentId, inputs } = request;
    // Runs of every kind (Run dialog, API, debug, schedules, triggers) stop when the license is over.
    await this.license?.assertRunsAllowed();
    const localUserId = request.local ? request.triggeredById : null;
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, isActive: true },
      include: { currentVersion: true, localCopies: { where: { userId: request.triggeredById }, include: { version: true } } },
    });
    // Others' never pushed tasks exist only in their local workspace.
    if (!task || (!task.currentVersion && !task.localCopies[0])) throw AppError.notFound('Task not found');
    const copy = localUserId !== null ? task.localCopies[0] : undefined;
    if (localUserId !== null && !copy) throw AppError.badRequest('This task is not in your local workspace. Pull or clone it first.');
    if (localUserId === null && !task.currentVersion) throw AppError.badRequest('Push the task before running it');

    // Disabled commands are left out and steps flattened into their commands (older agents know neither).
    const stored = withCanonicalLineNumbers(copy ? localCopyCommands(copy) : parseStoredCommands(task.currentVersion!));
    // Run from here: the commands before the starting point are left out (declarations still run).
    const source = request.startAt ? runFrom(stored, request.startAt) : stored;
    if (!source) {
      throw AppError.badRequest('Run from here starts at a command of the main level: not inside if, loop or try, and not a disabled one');
    }
    // Element commands also get the fallback locators derived from their properties table.
    // switch runs as if/elseif/else, loop --type:mail as mail --action:read + loop --type:list, loop --type:times
    // as a range loop and capture --technology:uia as a desktop command, which every agent knows.
    const called = await this.collectCalledTasks(
      { id: task.id, name: task.name, folderId: task.folderId },
      withTimesLoopsAsRange(withMailLoopsAsRead(withSwitchAsIf(withVariableCommands(withFallbackLocators(withBrowserUiCapturesAsDesktop(withoutSteps(withoutDisabled(source)))))))),
      localUserId,
    );
    const { commands, tasks } = called;
    const debug = request.debug
      ? { breakpoints: resolveBreakpoints(stored, request.debug.breakpoints ?? []), pauseOnError: request.debug.pauseOnError ?? true }
      : undefined;
    const healing = await this.healingFor(task.healingPolicy);
    const globals = await this.globalValues.forExecution();
    const images = await this.picturesFor([commands, ...tasks.map((called) => called.commands)]);

    // The Pending run marks the agent busy for the next start.
    const { agent, sent, execution } = await this.claimAgent(async () => {
      const agent = await this.pickAgent(agentId, request.agentGroupId, request.runner, request.person);
      this.ensureAgentRunsFlowBlocks(agent, [commands, ...tasks.map((calledTask) => calledTask.commands)]);
      // Screen conditions (if --type:elementexists…) as commands older agents know; formulas marked for the agent.
      const sent = withFormulasMarked(this.withScreenConditionsFor(agent, { commands, tasks }));
      const execution = await this.prisma.execution.create({
        data: {
          taskId: task.id,
          // A local run records the version its copy is based on (none for a task never pushed).
          taskVersionId: copy ? copy.versionId : task.currentVersion!.id,
          isLocal: copy !== undefined,
          agentId: agent,
          status: 'Pending',
          inputValuesJson: JSON.stringify(inputs),
          triggeredById: request.triggeredById,
          scheduleId: request.scheduleId,
          triggerId: request.triggerId ?? null,
        },
        include: EXECUTION_INCLUDE,
      });
      return { agent, sent, execution };
    });
    const executionId = execution.id.toString();
    this.hub.notifyExecutionsChanged();
    await this.audit.record({
      userId: request.triggeredById,
      action: AUDIT_ACTIONS.executionStart,
      entityType: 'Execution',
      entityId: executionId,
      details: {
        taskId: task.id,
        taskName: task.name,
        agentId: agent,
        ...(request.scheduleId ? { scheduleId: request.scheduleId } : {}),
        ...(request.triggerId ? { triggerId: request.triggerId } : {}),
        ...(debug ? { debug: true } : {}),
        ...(request.startAt ? { startAt: request.startAt } : {}),
        ...(copy ? { local: true } : {}),
      },
      ipAddress: request.ipAddress,
    });

    // Agents from before enclosed references (`$name$`) get the commands in the syntax they know.
    const enclosed = this.hub.agentSupports(agent, ENCLOSED_VARIABLES_CAPABILITY);
    const payload: ExecuteTaskPayload = enclosed
      ? { executionId, taskName: task.name, commands: sent.commands, inputs, tasks: sent.tasks, variableSyntax: VARIABLE_SYNTAX_VERSION, healing, globals, ...(images.length > 0 ? { images } : {}), ...(debug ? { debug } : {}) }
      : {
          executionId,
          taskName: task.name,
          commands: downgradeCommandReferences(sent.commands),
          inputs,
          tasks: sent.tasks.map((called) => ({ ...called, commands: downgradeCommandReferences(called.commands) })),
          healing,
          ...(debug ? { debug } : {}),
        };
    if (debug) {
      this.debugSessions.set(executionId, { agentId: agent, commands: stored, state: null, watchers: new Set(), abandonTimer: null });
      // The IDE subscribes right after the start; until then the run counts as watched.
      this.scheduleAbandonCheck(executionId);
    }
    const accepted = await this.hub.sendToAgent(agent, AGENT_EVENTS.execute, payload);
    if (!accepted) {
      await this.finish(executionId, 'Failed', null, 'The agent did not accept the task (offline, busy or not responding)');
    }
    return this.get(executionId);
  }

  async get(id: string): Promise<ExecutionDto> {
    const execution = await this.prisma.execution.findUnique({ where: { id: BigInt(id) }, include: EXECUTION_INCLUDE });
    if (!execution) throw AppError.notFound('Execution not found');
    return toDto(execution, this.pausedRuns.get(id));
  }

  /** Newest first, filtered; Runners and Users only see the runs they started. */
  async list(query: ListExecutionsInput, user: AuthUser): Promise<PaginatedExecutions> {
    const where: Prisma.ExecutionWhereInput = {
      ...visibleTo(user),
      ...(query.taskId ? { taskId: query.taskId } : {}),
      ...(query.agentId ? { agentId: query.agentId } : {}),
      ...(query.scheduleId ? { scheduleId: query.scheduleId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { task: { name: { contains: query.search } } } : {}),
    };
    const [total, executions] = await Promise.all([
      this.prisma.execution.count({ where }),
      this.prisma.execution.findMany({
        where,
        include: EXECUTION_INCLUDE,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { items: executions.map((execution) => toDto(execution, this.pausedRuns.get(execution.id.toString()))), total, page: query.page, pageSize: query.pageSize };
  }

  /** Like get, but executions the user may not see do not exist for them. */
  async getVisible(id: string, user: AuthUser): Promise<ExecutionDto> {
    const execution = await this.prisma.execution.findFirst({ where: { id: BigInt(id), ...visibleTo(user) }, include: EXECUTION_INCLUDE });
    if (!execution) throw AppError.notFound('Execution not found');
    return toDto(execution, this.pausedRuns.get(id));
  }

  async logs(id: string, user: AuthUser): Promise<ExecutionLogDto[]> {
    await this.getVisible(id, user);
    const logs = await this.prisma.executionLog.findMany({ where: { executionId: BigInt(id) }, orderBy: { id: 'asc' } });
    return logs.map((log) => ({
      id: log.id.toString(),
      timestamp: log.timestamp.toISOString(),
      level: log.logLevel as ExecutionLogDto['level'],
      message: log.message,
      lineNumber: log.lineNumber,
      commandType: log.commandType,
    }));
  }

  async cancel(id: string, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    const execution = await this.getVisible(id, actor);
    if (!ACTIVE_STATUSES.includes(execution.status)) throw AppError.conflict(`The execution is already ${execution.status.toLowerCase()}`);
    await this.audit.record({ userId: actor.id, action: AUDIT_ACTIONS.executionCancel, entityType: 'Execution', entityId: id, ipAddress });
    const delivered = await this.hub.sendToAgent(execution.agentId, AGENT_EVENTS.cancel, { executionId: id });
    // Without the agent nothing is running any more; with it, the agent reports Cancelled itself.
    if (!delivered) await this.finish(id, 'Cancelled', null, 'Cancelled while the agent was unreachable');
    return this.get(id);
  }

  /** Pauses a running execution before its next command (a debug run is paused in the debugger instead). */
  async pause(id: string, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    return this.setPaused(id, true, actor, ipAddress);
  }

  /** Resumes a paused execution (paused by pausetask, on the agent or here). */
  async resume(id: string, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    return this.setPaused(id, false, actor, ipAddress);
  }

  private async setPaused(id: string, paused: boolean, actor: AuthUser, ipAddress: string): Promise<ExecutionDto> {
    const execution = await this.getVisible(id, actor);
    if (execution.status !== 'Running') throw AppError.conflict(`The execution is ${execution.status.toLowerCase()}`);
    if (this.debugSessions.has(id)) throw AppError.conflict('A debug run is paused and resumed in the editor');
    if (execution.paused === paused) throw AppError.conflict(paused ? 'The execution is already paused' : 'The execution is not paused');
    const delivered = await this.hub.sendToAgent(execution.agentId, paused ? AGENT_EVENTS.pause : AGENT_EVENTS.resume, { executionId: id, by: actor.username });
    if (!delivered) throw AppError.conflict('The agent did not accept the request (the run may have moved on)');
    await this.audit.record({ userId: actor.id, action: paused ? AUDIT_ACTIONS.executionPause : AUDIT_ACTIONS.executionResume, entityType: 'Execution', entityId: id, ipAddress });
    return this.get(id);
  }

  /**
   * stoptask/pausetask/resumetask --name: the runs of another task that are active (pause: running
   * and not paused; resume: paused), on any agent. The calling run is left alone. Returns how many
   * runs were asked to stop, pause or resume. Only a run that is running on this agent may ask, and
   * it reaches the runs its starting user may see (every run with executions.viewAll, else their own).
   */
  async controlTaskRuns(agentId: number, request: AgentTaskControlPayload, accessOf: (userId: number) => Promise<AuthUser | null>): Promise<number> {
    const caller = await this.prisma.execution.findFirst({
      where: { id: BigInt(request.executionId), agentId, status: 'Running' },
      select: { id: true, triggeredById: true, task: { select: { folderId: true } } },
    });
    if (!caller) throw AppError.notFound('The calling execution is not running on this agent');
    const starter = caller.triggeredById === null ? null : await accessOf(caller.triggeredById);
    if (!starter) throw AppError.forbidden('The user who started this run can no longer control other runs');
    const [tasks, folders] = await Promise.all([
      this.prisma.task.findMany({ where: { isActive: true }, select: { id: true, name: true, folderId: true } }),
      this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } }),
    ]);
    const resolved = resolveTaskReference(request.task, caller.task.folderId, tasks, folders);
    if ('error' in resolved) throw AppError.badRequest(resolved.error);
    const runs = await this.prisma.execution.findMany({
      where: { taskId: resolved.task.id, status: { in: request.action === 'stop' ? ACTIVE_STATUSES : ['Running'] }, id: { not: caller.id }, ...visibleTo(starter) },
      select: { id: true, agentId: true },
    });
    let count = 0;
    for (const run of runs) {
      const id = run.id.toString();
      if (request.action !== 'stop' && (this.pausedRuns.has(id) === (request.action === 'pause') || this.debugSessions.has(id))) continue;
      const event = request.action === 'stop' ? AGENT_EVENTS.cancel : request.action === 'pause' ? AGENT_EVENTS.pause : AGENT_EVENTS.resume;
      const delivered = await this.hub.sendToAgent(run.agentId, event, { executionId: id, by: `task run ${request.executionId}`, ...(request.message ? { message: request.message } : {}) });
      if (!delivered && request.action === 'stop') await this.finish(id, 'Cancelled', null, `Stopped by run ${request.executionId} while the agent was unreachable`);
      if (delivered || request.action === 'stop') count++;
    }
    await this.audit.record({
      userId: caller.triggeredById,
      action: AUDIT_ACTIONS.executionTaskControl,
      entityType: 'Execution',
      entityId: request.executionId,
      details: { action: request.action, taskId: resolved.task.id, taskName: resolved.task.name, runs: count },
      ipAddress: null,
    });
    return count;
  }

  /**
   * Stops the runs that went past their task's maximum run time (Task details → Run time limit).
   * They end as Failed with the reason, so failure emails and the failure analysis apply. Debug
   * runs are left alone: someone is stepping through them. Returns the runs stopped.
   */
  async stopOverdue(now = new Date()): Promise<string[]> {
    const running = await this.prisma.execution.findMany({
      where: { status: 'Running', startedAt: { not: null }, task: { maxRunMinutes: { not: null } } },
      select: { id: true, agentId: true, startedAt: true, triggeredById: true, task: { select: { maxRunMinutes: true } } },
    });
    const stopped: string[] = [];
    for (const run of running) {
      const id = run.id.toString();
      const limit = run.task.maxRunMinutes!;
      if (this.timedOut.has(id) || this.debugSessions.has(id) || now.getTime() - run.startedAt!.getTime() < limit * 60_000) continue;
      const reason = `Stopped: the run went past the task's maximum run time of ${limit} minute${limit === 1 ? '' : 's'}`;
      this.timedOut.set(id, reason);
      stopped.push(id);
      // Recorded first: whoever sees the failed run finds why in the audit log.
      await this.audit.record({
        userId: run.triggeredById,
        action: AUDIT_ACTIONS.executionTimeout,
        entityType: 'Execution',
        entityId: id,
        details: { maxRunMinutes: limit },
        ipAddress: null,
      });
      const delivered = await this.hub.sendToAgent(run.agentId, AGENT_EVENTS.cancel, { executionId: id, by: 'run time limit', message: reason });
      if (!delivered) await this.finish(id, 'Failed', null, reason);
    }
    return stopped;
  }

  // ─── Debugging ──────────────────────────────────────────────────────

  /** The stopped state of a debug run, for an IDE that subscribes while it is stopped. */
  debugState(executionId: string): DebugState | null {
    return this.debugSessions.get(executionId)?.state ?? null;
  }

  /** A monitor socket subscribed to the execution (keeps a debug run from being abandoned). */
  watch(executionId: string, socketId: string): void {
    const session = this.debugSessions.get(executionId);
    if (!session) return;
    session.watchers.add(socketId);
    if (session.abandonTimer) clearTimeout(session.abandonTimer);
    session.abandonTimer = null;
  }

  /** The socket unsubscribed or disconnected; omit the id to forget it everywhere. */
  unwatch(socketId: string, executionId?: string): void {
    for (const [id, session] of this.debugSessions) {
      if (executionId !== undefined && id !== executionId) continue;
      if (session.watchers.delete(socketId) && session.watchers.size === 0) this.scheduleAbandonCheck(id);
    }
  }

  /** Stops a debug run nobody watches any more, so a stopped robot does not hold the agent forever. */
  private scheduleAbandonCheck(executionId: string): void {
    const session = this.debugSessions.get(executionId);
    if (!session || session.abandonTimer) return;
    session.abandonTimer = setTimeout(() => {
      session.abandonTimer = null;
      if (session.watchers.size > 0 || !this.debugSessions.has(executionId)) return;
      void (async () => {
        const delivered = await this.hub.sendToAgent(session.agentId, AGENT_EVENTS.cancel, { executionId });
        if (!delivered) await this.finish(executionId, 'Cancelled', null, 'Debugging stopped: the editor was closed');
      })().catch(() => undefined);
    }, DEBUG_ABANDON_MS);
    session.abandonTimer.unref();
  }

  /** The agent reports a stop or resume: remembered and passed on to the watching IDEs. */
  async handleDebugState(agentId: number, state: DebugState): Promise<void> {
    const session = this.debugSessions.get(state.executionId);
    if (!session || session.agentId !== agentId) return;
    session.state = state.state === 'Paused' ? state : null;
    this.hub.notifyExecution(state.executionId, MONITOR_EVENTS.debug, state);
  }

  /**
   * IDE → agent: continue, step, pause and breakpoint changes of a debug run, or commands to run
   * in the stopped run (answered with whether they went through, and why not).
   */
  async sendDebugCommand(command: DebugCommand, user: AuthUser): Promise<{ ok: boolean; message?: string }> {
    if (!can(user, 'tasks.debug')) throw AppError.forbidden('You do not have permission to debug tasks');
    await this.getVisible(command.executionId, user);
    const session = this.debugSessions.get(command.executionId);
    if (!session) throw AppError.conflict('The execution is not being debugged (it may have finished)');
    if (command.run) {
      // In the variable syntax the agent knows, like the run itself.
      const enclosed = this.hub.agentSupports(session.agentId, ENCLOSED_VARIABLES_CAPABILITY);
      // Typed data commands (string, number…) run as the variable command every agent knows.
      // switch runs as if/elseif/else, which every agent knows.
      // loop --type:mail runs as mail --action:read + loop --type:list.
      const known = withTimesLoopsAsRange(withMailLoopsAsRead(withSwitchAsIf(withVariableCommands(withBrowserUiCapturesAsDesktop(command.run.commands)))));
      this.ensureAgentRunsFlowBlocks(session.agentId, [known]);
      const { commands: forAgent } = withFormulasMarked(this.withScreenConditionsFor(session.agentId, { commands: known, tasks: [] }));
      const commands = enclosed ? forAgent : downgradeCommandReferences(forAgent);
      const reply = (await this.hub.requestFromAgent(session.agentId, AGENT_EVENTS.debug, { executionId: command.executionId, run: { commands } }, DEBUG_RUN_TIMEOUT_MS)) as { ok?: boolean; error?: string | null } | null;
      if (!reply) return { ok: false, message: 'The agent did not answer in time (the commands may still be running)' };
      return reply.ok ? { ok: true } : { ok: false, message: reply.error ?? 'The commands did not go through' };
    }
    // Breakpoints toggled during the run are mapped like those of the start: one on a step stops at
    // its first command, and those in disabled blocks are dropped (the agent never sees either).
    const forAgent = command.breakpoints ? { ...command, breakpoints: resolveBreakpoints(session.commands, command.breakpoints) } : command;
    const accepted = await this.hub.sendToAgent(session.agentId, AGENT_EVENTS.debug, forAgent);
    return accepted ? { ok: true } : { ok: false, message: 'The agent did not accept the command (the run may have moved on)' };
  }

  /**
   * The retry block and loop --index / --check:after run in the agent: a connected agent that does
   * not announce FLOW_BLOCKS_CAPABILITY would fail on retry or ignore the loop params, so such a
   * task is refused with a clear message instead. Likewise the task error handler (onerror) and
   * --onerror:continue for an agent without ERROR_HANDLING_CAPABILITY.
   */
  private ensureAgentRunsFlowBlocks(agentId: number, trees: readonly (readonly Command[])[]): void {
    if (!this.hub.isAgentConnected(agentId)) return;
    // The task error handler (onerror) and --onerror:continue run in the agent too (ERROR_HANDLING_CAPABILITY).
    const checks = [
      ...(this.hub.agentSupports(agentId, FLOW_BLOCKS_CAPABILITY) ? [] : [flowFeatureNeedingNewAgent]),
      ...(this.hub.agentSupports(agentId, ERROR_HANDLING_CAPABILITY) ? [] : [errorHandlingNeedingNewAgent]),
      // capture --action:extract (Extract data wizard) is run by the agent (WEB_EXTRACT_CAPABILITY).
      ...(this.hub.agentSupports(agentId, WEB_EXTRACT_CAPABILITY) ? [] : [webExtractNeedingNewAgent]),
      // Formulas in values (=$a$ * 2) are calculated by the agent (FORMULAS_CAPABILITY); older agents would take them as text.
      ...(this.hub.agentSupports(agentId, FORMULAS_CAPABILITY) ? [] : [formulaNeedingNewAgent]),
      // Data table join/distinct/groupby/lookup/aggregate and addcolumn --value (TABLE_OPERATIONS_CAPABILITY).
      ...(this.hub.agentSupports(agentId, TABLE_OPERATIONS_CAPABILITY) ? [] : [tableOperationNeedingNewAgent]),
      // excel --engine:excel and the actions only Microsoft Excel has (EXCEL_APP_CAPABILITY).
      ...(this.hub.agentSupports(agentId, EXCEL_APP_CAPABILITY) ? [] : [excelAppNeedingNewAgent]),
      // The document command (OCR of scanned documents, document understanding) and table fields of ai extract (DOCUMENTS_CAPABILITY).
      ...(this.hub.agentSupports(agentId, DOCUMENTS_CAPABILITY) ? [] : [documentNeedingNewAgent]),
      // --technology:uia2/uia3 on desktop elements (DESKTOP_TECHNOLOGY_CAPABILITY); older agents always use UI Automation 3.
      ...(this.hub.agentSupports(agentId, DESKTOP_TECHNOLOGY_CAPABILITY) ? [] : [desktopTechnologyNeedingNewAgent]),
      // mail --username/--password typed in instead of a vault credential (MAIL_LOGIN_CAPABILITY).
      ...(this.hub.agentSupports(agentId, MAIL_LOGIN_CAPABILITY) ? [] : [mailLoginNeedingNewAgent]),
      // mail --action:send without --smtp, through the server's mail settings (SERVER_MAIL_CAPABILITY).
      ...(this.hub.agentSupports(agentId, SERVER_MAIL_CAPABILITY) ? [] : [serverMailNeedingNewAgent]),
      // file --action:tobase64|frombase64 (FILE_BASE64_CAPABILITY).
      ...(this.hub.agentSupports(agentId, FILE_BASE64_CAPABILITY) ? [] : [fileBase64NeedingNewAgent]),
    ];
    for (const tree of trees) {
      for (const check of checks) {
        const feature = check(tree);
        if (feature) throw AppError.badRequest(`The task uses ${feature}, which this agent's version cannot run. Update the agent to the current Botream Agent version`);
      }
    }
  }

  /**
   * Screen conditions (if/elseif --type:elementexists, desktopelementexists, imageexists and their
   * "not" forms) for an agent that does not announce SCREEN_CONDITIONS_CAPABILITY: rewritten into
   * a wait / image check and if --type:boolean, which every agent runs. What cannot be rewritten
   * (a picture that must disappear within a time) is refused with a clear message.
   */
  private withScreenConditionsFor(
    agentId: number,
    run: { commands: Command[]; tasks: ExecuteTaskPayload['tasks'] },
  ): { commands: Command[]; tasks: ExecuteTaskPayload['tasks'] } {
    if (this.hub.agentSupports(agentId, SCREEN_CONDITIONS_CAPABILITY)) return run;
    for (const tree of [run.commands, ...run.tasks.map((called) => called.commands)]) {
      const feature = screenConditionNeedingNewAgent(tree);
      if (feature) throw AppError.badRequest(`The task uses ${feature}, which this agent's version cannot run. Update the agent to the current Botream Agent version`);
    }
    return {
      commands: withScreenConditionCommands(run.commands),
      tasks: run.tasks.map((called) => ({ ...called, commands: withScreenConditionCommands(called.commands) })),
    };
  }

  private endDebugSession(executionId: string): void {
    const session = this.debugSessions.get(executionId);
    if (!session) return;
    if (session.abandonTimer) clearTimeout(session.abandonTimer);
    this.debugSessions.delete(executionId);
  }

  // ─── Agent reports ──────────────────────────────────────────────────

  /** The agent paused or resumed a run: remembered (for the pages that load it) and passed on to the watchers. */
  async handlePaused(agentId: number, payload: AgentPausedPayload): Promise<void> {
    const owned = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId, status: 'Running' }, select: { id: true } });
    if (!owned) return;
    if (payload.paused) this.pausedRuns.set(payload.executionId, { message: payload.message ?? null });
    else this.pausedRuns.delete(payload.executionId);
    this.hub.notifyExecution(payload.executionId, MONITOR_EVENTS.status, await this.get(payload.executionId));
    this.hub.notifyExecutionsChanged();
  }

  async markRunning(agentId: number, executionId: string): Promise<void> {
    const updated = await this.prisma.execution.updateMany({
      where: { id: BigInt(executionId), agentId, status: 'Pending' },
      data: { status: 'Running', startedAt: new Date() },
    });
    if (updated.count > 0) {
      this.hub.notifyExecution(executionId, MONITOR_EVENTS.status, await this.get(executionId));
      this.hub.notifyExecutionsChanged();
    }
  }

  async appendLogs(agentId: number, payload: AgentLogPayload): Promise<void> {
    // Active runs, and the last batch of one that just finished (it may arrive right after the result).
    const execution = await this.prisma.execution.findFirst({
      where: {
        id: BigInt(payload.executionId),
        agentId,
        OR: [{ status: { in: ACTIVE_STATUSES } }, { completedAt: { gte: new Date(Date.now() - LATE_LOG_GRACE_MS) } }],
      },
      select: { id: true },
    });
    if (!execution) return;
    const entries = (await this.settings.get('executions.storeDebugLogs')) ? payload.entries : payload.entries.filter((entry) => entry.level !== 'Debug');
    if (entries.length === 0) return;
    await this.prisma.executionLog.createMany({
      data: entries.map((entry) => ({
        executionId: execution.id,
        timestamp: new Date(entry.timestamp),
        logLevel: entry.level,
        message: entry.message,
        lineNumber: entry.line ?? null,
        commandType: entry.commandType ?? null,
      })),
    });
    this.hub.notifyExecution(payload.executionId, MONITOR_EVENTS.log, { executionId: payload.executionId, entries });
  }

  async complete(agentId: number, payload: AgentCompletePayload): Promise<void> {
    // A finished run keeps its result: a late or repeated report changes nothing.
    const owned = await this.prisma.execution.findFirst({ where: { id: BigInt(payload.executionId), agentId, status: { in: ACTIVE_STATUSES } }, select: { id: true } });
    if (!owned) return;
    const error = payload.error
      ? `${payload.error.line ? `Line ${payload.error.line}: ` : ''}${payload.error.message}`
      : null;
    // Written before the status changes, so the page that refreshes on "Failed" already finds it.
    if (payload.status === 'Failed' && payload.error && (payload.error.variables || payload.error.screenshot || payload.error.line)) {
      const { line, commandType, type, variables, screenshot } = payload.error;
      const image = screenshot ? Buffer.from(screenshot.data, 'base64') : null;
      const data = {
        line: line ?? null,
        commandType: commandType ?? null,
        errorType: type ?? null,
        variablesJson: variables ? JSON.stringify(variables) : null,
        imageContentType: screenshot?.contentType ?? null,
        imageData: image,
        imageWidth: screenshot?.width ?? null,
        imageHeight: screenshot?.height ?? null,
      };
      await this.prisma.executionFailure.upsert({ where: { executionId: owned.id }, create: { executionId: owned.id, ...data }, update: data });
    }
    // A run the server stopped for its run time limit failed, whatever the agent calls it.
    const timeout = this.timedOut.get(payload.executionId);
    if (timeout && payload.status === 'Cancelled') await this.finish(payload.executionId, 'Failed', payload.outputs ?? null, timeout);
    else await this.finish(payload.executionId, payload.status, payload.outputs ?? null, error);
  }

  /** Where and with which values a run failed; null for runs without details (older agents, cancelled runs). */
  async failure(id: string, user: AuthUser): Promise<ExecutionFailureDto | null> {
    await this.getVisible(id, user);
    const failure = await this.prisma.executionFailure.findUnique({
      where: { executionId: BigInt(id) },
      select: { line: true, commandType: true, errorType: true, variablesJson: true, imageWidth: true, imageHeight: true, analysis: true, analysisModel: true, analyzedAt: true },
    });
    if (!failure) return null;
    return {
      line: failure.line,
      commandType: failure.commandType,
      errorType: failure.errorType === 'Business' || failure.errorType === 'System' ? failure.errorType : null,
      variables: parseJsonRecord(failure.variablesJson),
      screenshot: failure.imageWidth !== null && failure.imageHeight !== null ? { width: failure.imageWidth, height: failure.imageHeight } : null,
      analysis: failure.analysis && failure.analyzedAt ? { analysis: failure.analysis, model: failure.analysisModel ?? '', analyzedAt: failure.analyzedAt.toISOString() } : null,
    };
  }

  /** The screen picture of a failed run (bytes and content type), or null. */
  async failureScreenshot(id: string, user: AuthUser): Promise<{ contentType: string; data: Uint8Array } | null> {
    await this.getVisible(id, user);
    const failure = await this.prisma.executionFailure.findUnique({ where: { executionId: BigInt(id) }, select: { imageContentType: true, imageData: true } });
    return failure?.imageData && failure.imageContentType ? { contentType: failure.imageContentType, data: failure.imageData } : null;
  }

  /** Executions an agent was running when it disconnected can never finish. */
  async failActiveOnAgent(agentId: number, reason: string): Promise<void> {
    const active = await this.prisma.execution.findMany({ where: { agentId, status: { in: ACTIVE_STATUSES } }, select: { id: true } });
    for (const { id } of active) await this.finish(id.toString(), 'Failed', null, reason);
  }

  /** On server start: whatever was in flight lost its connection. */
  async failAllActive(reason: string): Promise<void> {
    await this.prisma.execution.updateMany({
      where: { status: { in: ACTIVE_STATUSES } },
      data: { status: 'Failed', errorMessage: reason, completedAt: new Date() },
    });
  }

  private async finish(executionId: string, status: ExecutionStatus, outputs: Record<string, unknown> | null, errorMessage: string | null): Promise<void> {
    const execution = await this.prisma.execution.findUnique({ where: { id: BigInt(executionId) }, select: { startedAt: true, createdAt: true } });
    if (!execution) return;
    const completedAt = new Date();
    const updated = await this.prisma.execution.updateMany({
      where: { id: BigInt(executionId), status: { in: ACTIVE_STATUSES } },
      data: {
        status,
        completedAt,
        durationMs: completedAt.getTime() - (execution.startedAt ?? execution.createdAt).getTime(),
        outputValuesJson: outputs ? JSON.stringify(outputs) : null,
        errorMessage,
      },
    });
    this.timedOut.delete(executionId);
    if (updated.count > 0) {
      this.endDebugSession(executionId);
      this.pausedRuns.delete(executionId);
      const finished = await this.get(executionId);
      this.hub.notifyExecution(executionId, MONITOR_EVENTS.status, finished);
      this.hub.notifyExecutionsChanged();
      for (const listener of this.finishListeners) listener(finished);
    }
  }

  /**
   * The requested agent, or the first connected, approved agent without an active execution
   * (of the group, when one is given). Workstation agents take no Runner license seat, so they run
   * only what a user who edits tasks starts by hand: schedules and triggers ('unattended') and
   * other users' runs go to robot agents (and agents too old to report their mode).
   */
  private claimAgent<T>(claim: () => Promise<T>): Promise<T> {
    const result = this.agentClaims.then(claim);
    this.agentClaims = result.catch(() => undefined);
    return result;
  }

  private async pickAgent(agentId: number | undefined, agentGroupId: number | null, runner: RunStarter, person?: AgentUser): Promise<number> {
    const busy = new Set(
      (await this.prisma.execution.findMany({ where: { status: { in: ACTIVE_STATUSES } }, select: { agentId: true } })).map((e) => e.agentId),
    );
    const robotsOnly = runner !== 'botCreator' || person === undefined;
    if (agentId !== undefined) {
      const agent = await this.prisma.agent.findFirst({ where: { id: agentId, isActive: true } });
      if (!agent) throw AppError.notFound('Agent not found');
      if (agent.approvalStatus !== 'Approved') throw AppError.conflict(`Agent '${agent.name}' is not approved`);
      if (runner === 'unattended' && agent.unattended === false) throw workstationRefusal(agent.name);
      // By hand: a workstation is its owner's (and agent managers') — tasks run there as that person.
      const refusal = person ? workstationRunRefusal(agent, person) : agent.unattended === false ? `'${agent.name}' is a workstation agent` : null;
      if (refusal) throw AppError.forbidden(refusal);
      if (!this.hub.isAgentConnected(agentId)) throw AppError.conflict(`Agent '${agent.name}' is offline`);
      if (busy.has(agentId)) throw AppError.conflict(`Agent '${agent.name}' is already running a task`);
      return agentId;
    }
    const connected = this.hub.connectedAgentIds();
    const candidates = await this.prisma.agent.findMany({
      where: {
        id: { in: connected },
        isActive: true,
        approvalStatus: 'Approved',
        ...(agentGroupId !== null ? { groupMembers: { some: { agentGroupId } } } : {}),
        // Never someone else's workstation: robots, plus the person's own workstations.
        ...(person && runner !== 'unattended' ? manualRunAgentsWhere(person) : RUNNER_AGENT_WHERE),
      },
      orderBy: { name: 'asc' },
      select: { id: true },
    });
    const free = candidates.find((agent) => !busy.has(agent.id));
    if (free) return free.id;
    const kind = robotsOnly ? 'robot agent' : 'agent';
    if (agentGroupId !== null) throw AppError.conflict(candidates.length === 0 ? `No ${kind} of the group is online` : `All online ${kind}s of the group are busy`);
    if (connected.length === 0) throw AppError.conflict('No agent is online');
    throw AppError.conflict(candidates.length === 0 ? `No approved ${kind} is online` : `All online ${kind}s are busy`);
  }

  /** The pictures `image --image:<id>` commands of the run look for (ids of capture images; files on the agent are read there). */
  private async picturesFor(trees: readonly (readonly Command[])[]): Promise<NonNullable<ExecuteTaskPayload['images']>> {
    const ids = new Set<string>();
    const visit = (list: readonly Command[]) => {
      for (const command of list) {
        // image commands, wait --type:image|imagegone and if/elseif --type:imageexists|imagenotexists.
        for (const node of [command, ...(command.branches ?? [])]) {
          const picture = screenPictureOf(node);
          if (picture) ids.add(picture);
        }
        if (command.body) visit(command.body);
        for (const clause of command.branches ?? []) visit(clause.body);
      }
    };
    for (const tree of trees) visit(tree);
    if (ids.size === 0) return [];
    const pictures = await this.prisma.captureImage.findMany({ where: { id: { in: [...ids] } }, select: { id: true, contentType: true, data: true } });
    return pictures.map((picture) => ({ id: picture.id, contentType: picture.contentType, data: Buffer.from(picture.data).toString('base64') }));
  }

  /**
   * The run's self-healing: the task's policy, or the system setting when it has none. `enabled`
   * keeps agents that predate policies from healing in a suggest-only task.
   */
  private async healingFor(taskPolicy: string | null): Promise<NonNullable<ExecuteTaskPayload['healing']>> {
    const settings = await this.settings.getMany(['healing.enabled', 'healing.threshold', 'healing.protectRiskyClicks']);
    const mode: HealingPolicy = parseHealingPolicy(taskPolicy) ?? (settings['healing.enabled'] ? 'auto' : 'off');
    return { enabled: mode === 'auto', threshold: settings['healing.threshold'], mode, protectRiskyClicks: settings['healing.protectRiskyClicks'] };
  }

  /**
   * Current versions of every task reachable through runtask, so the agent can run them offline.
   * A local run (localUserId) takes the user's local copies where there are any.
   * Task names are unique per folder only, so each `runtask --name` is resolved here (a folder
   * path, or a name in the caller's folder, else the only task of that name) and rewritten to
   * an unambiguous reference (the name when no other task has it, else the full path); the called
   * tasks are sent under that reference. Dynamic names (`$name$`)
   * are left to the agent.
   */
  private async collectCalledTasks(
    root: ReferenceTask,
    commands: readonly Command[],
    localUserId: number | null = null,
  ): Promise<{ commands: Command[]; tasks: ExecuteTaskPayload['tasks'] }> {
    // Public tasks, plus the user's own local ones on a local run.
    const visible: Prisma.TaskWhereInput =
      localUserId === null
        ? { currentVersionId: { not: null } }
        : { OR: [{ currentVersionId: { not: null } }, { localCopies: { some: { userId: localUserId } } }] };
    const [tasks, folders] = await Promise.all([
      this.prisma.task.findMany({ where: { isActive: true, ...visible }, select: { id: true, name: true, folderId: true } }),
      this.prisma.taskFolder.findMany({ select: { id: true, name: true, parentFolderId: true } }),
    ]);
    const pending: ReferenceTask[] = [];
    const rewrite = (list: readonly Command[], callerFolderId: number | null): Command[] =>
      list.map((command) => {
        let { params } = command;
        if (command.type === 'runtask' && params.name && findReferences(params.name).length === 0) {
          const result = resolveTaskReference(params.name, callerFolderId, tasks, folders);
          if ('error' in result) throw AppError.badRequest(`runtask: ${result.error}`);
          params = { ...params, name: taskReferenceFor(result.task, tasks, folders) };
          pending.push(result.task);
        }
        return {
          ...command,
          params,
          ...(command.body ? { body: rewrite(command.body, callerFolderId) } : {}),
          ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: rewrite(clause.body, callerFolderId) })) } : {}),
        };
      });

    const rootCommands = rewrite(commands, root.folderId);
    const found = new Map<number, ExecuteTaskPayload['tasks'][number]>();
    while (pending.length > 0) {
      const target = pending.pop()!;
      if (found.has(target.id)) continue;
      const path = taskReferenceFor(target, tasks, folders);
      const called = await this.prisma.task.findFirst({
        where: { id: target.id, isActive: true },
        include: { currentVersion: true, localCopies: { where: { userId: localUserId ?? -1 }, include: { version: true } } },
      });
      const calledCopy = called?.localCopies[0];
      if (!called?.currentVersion && !calledCopy) throw AppError.badRequest(`runtask calls '${path}', which has never been pushed`);
      // Registered before its own calls are rewritten, so recursion ends here.
      const policy = parseHealingPolicy(called?.healingPolicy);
      const entry: ExecuteTaskPayload['tasks'][number] = { name: path, commands: [], ...(policy ? { healingMode: policy } : {}) };
      found.set(target.id, entry);
      const calledCommands = calledCopy ? localCopyCommands(calledCopy) : parseStoredCommands(called!.currentVersion!);
      entry.commands = rewrite(withTimesLoopsAsRange(withMailLoopsAsRead(withSwitchAsIf(withVariableCommands(withFallbackLocators(withBrowserUiCapturesAsDesktop(withoutSteps(withoutDisabled(withCanonicalLineNumbers(calledCommands))))))))), target.folderId);
    }
    return { commands: rootCommands, tasks: [...found.values()] };
  }
}
