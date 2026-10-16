import { z } from 'zod';
import { cronError } from '../schedule/cron.js';

/**
 * Schedules run a task on a cron expression. Missed runs (server down at the time):
 * `Skip` ignores them, `RunOnce` runs the task once when the server is back.
 */
export const MISSED_EXECUTION_POLICIES = ['Skip', 'RunOnce'] as const;
export type MissedExecutionPolicy = (typeof MISSED_EXECUTION_POLICIES)[number];

/**
 * Outcome of the last trigger: an execution started, or why it could not. `Waiting`: no agent
 * was free at the time, and the run waits for one (see `waitForAgentMinutes`).
 */
export const SCHEDULE_RUN_STATUSES = ['Started', 'Skipped', 'Failed', 'Waiting'] as const;

/** Longest time a run may wait for a free agent (a day: the next run of a daily schedule). */
export const MAX_WAIT_FOR_AGENT_MINUTES = 24 * 60;

const waitForAgentMinutesSchema = z.number().int().min(0).max(MAX_WAIT_FOR_AGENT_MINUTES);

/** Waking machines needs a known target: a single agent or a group, not "any agent". */
export const WAKE_NEEDS_TARGET_MESSAGE = 'Choose an agent or an agent group to wake: "Any available agent" cannot be woken';

export const cronExpressionSchema = z
  .string()
  .trim()
  .min(1, 'Enter a schedule')
  .max(100)
  .superRefine((expression, context) => {
    const error = cronError(expression);
    if (error) context.addIssue({ code: 'custom', message: error });
  });

export const scheduleDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  taskId: z.number().int(),
  taskName: z.string(),
  /** Null: any available agent. */
  agentId: z.number().int().nullable(),
  agentName: z.string().nullable(),
  /** Runs on the first free agent of this group (instead of a single agent). */
  agentGroupId: z.number().int().nullable(),
  agentGroupName: z.string().nullable(),
  cronExpression: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  isActive: z.boolean(),
  missedExecutionPolicy: z.enum(MISSED_EXECUTION_POLICIES),
  /** When no agent is free at the time, the run waits this long for one (0: it is skipped). */
  waitForAgentMinutes: z.number().int(),
  /** Wake the target agents' machines with Wake-on-LAN when they are offline at the time. */
  wakeAgents: z.boolean(),
  /** Since when a run waits for an agent (null: none waits). */
  waitingSince: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  lastStatus: z.enum(SCHEDULE_RUN_STATUSES).nullable(),
  lastMessage: z.string().nullable(),
  /** The execution started by the last trigger, if any. */
  lastExecutionId: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type ScheduleDto = z.infer<typeof scheduleDtoSchema>;
export const scheduleListSchema = z.array(scheduleDtoSchema);

/** `GET /schedules/status`: whether schedules fire right now, and the time zone their times are in. */
export interface ScheduleStatusDto {
  schedulerAvailable: boolean;
  /** IANA name, e.g. Europe/Istanbul: cron expressions are read in the server's time zone. */
  timeZone: string;
}

export const createScheduleRequestSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(100),
    taskId: z.number().int().positive(),
    agentId: z.number().int().positive().nullable().optional(),
    agentGroupId: z.number().int().positive().nullable().optional(),
    cronExpression: cronExpressionSchema,
    inputs: z.record(z.string(), z.unknown()).default({}),
    isActive: z.boolean().default(true),
    missedExecutionPolicy: z.enum(MISSED_EXECUTION_POLICIES).default('Skip'),
    waitForAgentMinutes: waitForAgentMinutesSchema.default(0),
    wakeAgents: z.boolean().default(false),
  })
  .refine((schedule) => !schedule.wakeAgents || schedule.agentId != null || schedule.agentGroupId != null, { message: WAKE_NEEDS_TARGET_MESSAGE, path: ['wakeAgents'] });
export type CreateScheduleRequest = z.input<typeof createScheduleRequestSchema>;

export const updateScheduleRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  taskId: z.number().int().positive().optional(),
  agentId: z.number().int().positive().nullable().optional(),
  agentGroupId: z.number().int().positive().nullable().optional(),
  cronExpression: cronExpressionSchema.optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
  missedExecutionPolicy: z.enum(MISSED_EXECUTION_POLICIES).optional(),
  waitForAgentMinutes: waitForAgentMinutesSchema.optional(),
  wakeAgents: z.boolean().optional(),
});
export type UpdateScheduleRequest = z.input<typeof updateScheduleRequestSchema>;
