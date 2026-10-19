import { z } from 'zod';

// ─── Business units ───────────────────────────────────────────────────
// Departments or teams automations work for (Finance, HR…): the axis performance is reported on.

export const businessUnitDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  /** Tasks assigned to the unit. */
  taskCount: z.number().int(),
});
export type BusinessUnitDto = z.infer<typeof businessUnitDtoSchema>;
export const businessUnitListSchema = z.array(businessUnitDtoSchema);

export const saveBusinessUnitRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type SaveBusinessUnitRequest = z.input<typeof saveBusinessUnitRequestSchema>;

// ─── Task performance settings ────────────────────────────────────────

/** What a task's runs are measured with (Task details → Performance). */
export const taskPerformanceSettingsSchema = z.object({
  /** Record every run: start, end, robot, machine, units, human time, robot time, business unit. */
  measurePerformance: z.boolean(),
  businessUnitId: z.number().int().positive().nullable(),
  /** Business transactions one run handles. */
  unitCount: z.number().int().min(1).max(1_000_000),
  /** Seconds a person needs for one unit; null when unknown (savings cannot be computed then). */
  humanSeconds: z.number().min(0).max(1_000_000_000).nullable(),
});
export type TaskPerformanceSettings = z.infer<typeof taskPerformanceSettingsSchema>;

// ─── Agent protocol ───────────────────────────────────────────────────

export const PERFORMANCE_EVENTS = {
  /** Agent → server: measured loop rounds of a running execution (batched). */
  report: 'task:performance',
} as const;

export const performanceEntrySchema = z.object({
  /** Line of the loop command. */
  line: z.number().int().nullable().optional(),
  startedAt: z.string(),
  completedAt: z.string(),
  unitCount: z.number().int().min(0).max(1_000_000),
  /** Seconds a person would have needed for the round's units (0 when the task gives none). */
  humanSeconds: z.number().min(0).max(1_000_000_000),
  /** Overrides the task's business unit for this round (name as written in the task). */
  businessUnit: z.string().max(100).nullable().optional(),
  succeeded: z.boolean(),
});
export type PerformanceEntry = z.infer<typeof performanceEntrySchema>;

export const agentPerformancePayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  entries: z.array(performanceEntrySchema).max(500),
});
export type AgentPerformancePayload = z.infer<typeof agentPerformancePayloadSchema>;

// ─── Report ───────────────────────────────────────────────────────────

export const PERFORMANCE_SCOPES = ['Task', 'Loop'] as const;
export type PerformanceScope = (typeof PERFORMANCE_SCOPES)[number];

export const PERFORMANCE_GROUPINGS = ['task', 'businessUnit', 'agent', 'day', 'month'] as const;
export type PerformanceGrouping = (typeof PERFORMANCE_GROUPINGS)[number];

export const performanceQuerySchema = z.object({
  /** Inclusive start / exclusive end of the period (ISO dates or date-times); default: the last 30 days. */
  from: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  to: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  businessUnitId: z.coerce.number().int().positive().optional(),
  /** `0`: records without a business unit. */
  agentId: z.coerce.number().int().positive().optional(),
  taskId: z.coerce.number().int().positive().optional(),
  scope: z.enum(PERFORMANCE_SCOPES).optional(),
  groupBy: z.enum(PERFORMANCE_GROUPINGS).default('task'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type PerformanceQuery = z.input<typeof performanceQuerySchema>;

/** Totals of a set of records; savings = human time − robot time. */
export const performanceTotalsSchema = z.object({
  records: z.number().int(),
  succeeded: z.number().int(),
  unitCount: z.number().int(),
  humanSeconds: z.number(),
  robotSeconds: z.number(),
  /** Human time of the succeeded records: the work people no longer do (failed work goes back to them). */
  succeededHumanSeconds: z.number(),
  /** Full-time employees the succeeded work stands for: its human hours ÷ the hours one FTE works in the same time. */
  fte: z.number(),
  /** Succeeded human hours × the hourly cost; null when no hourly cost is set. */
  costSaved: z.number().nullable(),
});
export type PerformanceTotals = z.infer<typeof performanceTotalsSchema>;

export const performanceGroupSchema = performanceTotalsSchema.extend({
  /** Task id, business unit id, agent id, `YYYY-MM-DD` or `YYYY-MM`; null for "no business unit". */
  key: z.string().nullable(),
  label: z.string(),
});
export type PerformanceGroup = z.infer<typeof performanceGroupSchema>;

/** What the FTE and cost figures are based on (Settings → Performance) and the period at the same pace for a year. */
export const performanceValueSchema = z.object({
  fteHoursPerMonth: z.number(),
  /** 0 when not set. */
  hourlyCost: z.number(),
  currency: z.string(),
  /** Days in the period. */
  periodDays: z.number(),
  /** Succeeded human hours over a year at the pace of the period. */
  annualHoursSaved: z.number(),
  annualCostSaved: z.number().nullable(),
});
export type PerformanceValue = z.infer<typeof performanceValueSchema>;

/** Human and robot time per day (periods up to 92 days) or per month, for the chart. */
export const performanceTrendPointSchema = z.object({
  /** `YYYY-MM-DD` or `YYYY-MM`. */
  period: z.string(),
  humanSeconds: z.number(),
  robotSeconds: z.number(),
  succeededHumanSeconds: z.number(),
});
export type PerformanceTrendPoint = z.infer<typeof performanceTrendPointSchema>;

export const performanceRecordDtoSchema = z.object({
  id: z.string(),
  executionId: z.string(),
  taskId: z.number().int(),
  taskName: z.string(),
  businessUnit: z.string().nullable(),
  agentName: z.string(),
  machineName: z.string().nullable(),
  scope: z.enum(PERFORMANCE_SCOPES),
  line: z.number().int().nullable(),
  startedAt: z.string(),
  completedAt: z.string(),
  unitCount: z.number().int(),
  humanSeconds: z.number(),
  robotSeconds: z.number(),
  succeeded: z.boolean(),
});
export type PerformanceRecordDto = z.infer<typeof performanceRecordDtoSchema>;

export const performanceReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  totals: performanceTotalsSchema,
  value: performanceValueSchema,
  groups: z.array(performanceGroupSchema),
  trend: z.object({ unit: z.enum(['day', 'month']), points: z.array(performanceTrendPointSchema) }),
  records: z.object({ items: z.array(performanceRecordDtoSchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() }),
});
export type PerformanceReport = z.infer<typeof performanceReportSchema>;
