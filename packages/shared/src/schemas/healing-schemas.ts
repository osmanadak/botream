import { z } from 'zod';

/**
 * Self-healing: when an element is not found by its selector or fallbacks, the agent picks the
 * element most similar to the one captured (its object properties) and reports what it did.
 */
export const HEALING_EVENTS = {
  /** Agent → server: elements healed during a run (batched, ack). */
  report: 'task:healing',
} as const;

export const HEALING_KINDS = ['web', 'desktop'] as const;

/**
 * What self-healing may do in a task: `auto` uses the most similar element, `suggest` only
 * reports it (the step fails, the editor suggests it), `off` fails the step. A task without a
 * policy follows Settings → Self-healing.
 */
export const HEALING_POLICIES = ['auto', 'suggest', 'off'] as const;
export type HealingPolicy = (typeof HEALING_POLICIES)[number];

/** A stored task policy, or null when it is unset (or unknown). */
export function parseHealingPolicy(value: string | null | undefined): HealingPolicy | null {
  return (HEALING_POLICIES as readonly string[]).includes(value ?? '') ? (value as HealingPolicy) : null;
}
export type HealingKind = (typeof HEALING_KINDS)[number];

/** One healed element: what was looked for, what was used instead, and how similar it was. */
export const healingEntrySchema = z.object({
  /** The command's id (the editor's block). */
  commandId: z.string().min(1).max(100),
  line: z.number().int().nullish(),
  kind: z.enum(HEALING_KINDS),
  /** The locator that found nothing: a selector, or `by=target` on the desktop. */
  original: z.string().max(4000),
  /** The locator used instead for this run. */
  healed: z.string().max(4000),
  /** 0 … 1. */
  score: z.number().min(0).max(1),
  /** The used element's object properties (same names as the properties table). */
  properties: z.record(z.string(), z.string().max(4000)),
  /** False when the element was only suggested (the task's policy, or a click that cannot be undone). Absent: older agents, always used. */
  used: z.boolean().optional(),
});
export type HealingEntry = z.infer<typeof healingEntrySchema>;

export const agentHealingPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  entries: z.array(healingEntrySchema).max(200),
});
export type AgentHealingPayload = z.infer<typeof agentHealingPayloadSchema>;

/** Body of POST /healings/lookup: the editor's command ids. */
export const healingLookupRequestSchema = z.object({
  commandIds: z.array(z.string().min(1).max(100)).max(5000),
});

/** What the editor shows on a command that was healed: the latest healing and how often. */
export const healingSuggestionSchema = z.object({
  commandId: z.string(),
  kind: z.enum(HEALING_KINDS),
  /** Runs in which the command was healed. */
  count: z.number().int(),
  lastAt: z.string(),
  score: z.number(),
  original: z.string(),
  healed: z.string(),
  properties: z.record(z.string(), z.string()),
  /** Whether the run used the element (false: only suggested, the step failed). */
  used: z.boolean(),
});
export type HealingSuggestion = z.infer<typeof healingSuggestionSchema>;

// ─── Failure analysis ────────────────────────────────────────────────

/** Body of POST /executions/:id/failure/analysis. */
export const failureAnalysisRequestSchema = z.object({
  /** BCP 47 language the answer should be written in (the browser's), e.g. tr-TR. */
  language: z.string().max(20).optional(),
});

export const failureAnalysisSchema = z.object({
  /** Plain text (short paragraphs and dash lists). */
  analysis: z.string(),
  model: z.string(),
  analyzedAt: z.string(),
});
export type FailureAnalysis = z.infer<typeof failureAnalysisSchema>;

// ─── Selector health ─────────────────────────────────────────────────

export const ELEMENT_EVENTS = {
  /** Agent → server: how each element command found its element in a run (once per run, ack). */
  report: 'task:elements',
} as const;

/** How an element command found its element: own locator, fallback, self-healing, not at all. */
export const ELEMENT_OUTCOMES = ['Found', 'Fallback', 'Healed', 'Failed'] as const;
export type ElementOutcome = (typeof ELEMENT_OUTCOMES)[number];

export const elementHealthEntrySchema = z.object({
  commandId: z.string().min(1).max(100),
  line: z.number().int().nullish(),
  kind: z.enum(HEALING_KINDS),
  /** The worst outcome of the run (a command in a loop runs many times). */
  outcome: z.enum(ELEMENT_OUTCOMES),
  /** 0 … 1: how much the element still looks like the captured one (lowest of the run); null when it could not be read. */
  score: z.number().min(0).max(1).nullable(),
  uses: z.number().int().min(1),
});
export type ElementHealthEntry = z.infer<typeof elementHealthEntrySchema>;

export const agentElementHealthPayloadSchema = z.object({
  executionId: z.string().regex(/^\d+$/),
  entries: z.array(elementHealthEntrySchema).max(500),
});
export type AgentElementHealthPayload = z.infer<typeof agentElementHealthPayloadSchema>;

/**
 * A selector's state, from its latest run: Broken (not found), Healed (self-healing found it),
 * Fallback (a fallback locator found it), Drifting (found, but the element changed since the
 * capture: below Settings → Self-healing → drift warning), Healthy.
 */
export const SELECTOR_STATUSES = ['Broken', 'Healed', 'Fallback', 'Drifting', 'Healthy'] as const;
export type SelectorStatus = (typeof SELECTOR_STATUSES)[number];

export const selectorHealthQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});
export type SelectorHealthQuery = z.input<typeof selectorHealthQuerySchema>;

export const selectorHealthSummarySchema = z.object({
  days: z.number().int(),
  /** Element commands that ran in the period, by their latest status. */
  checked: z.number().int(),
  statuses: z.object({ Broken: z.number().int(), Healed: z.number().int(), Fallback: z.number().int(), Drifting: z.number().int(), Healthy: z.number().int() }),
  /** Element uses in the period that self-healing / a fallback rescued. */
  healedSteps: z.number().int(),
  fallbackSteps: z.number().int(),
  /** Runs that completed although an element had to be healed or found by a fallback: failures prevented. */
  preventedFailures: z.number().int(),
});
export type SelectorHealthSummary = z.infer<typeof selectorHealthSummarySchema>;

export const selectorHealthItemSchema = z.object({
  commandId: z.string(),
  /** The task the command belongs to (null when it is no longer in the task, local copy or any current version). */
  taskId: z.number().int().nullable(),
  /**
   * Where the command is: `local` — the viewer's own local copy (runs from the editor), `public` —
   * the task's current version. The editor opens the task there with the command selected.
   */
  workspace: z.enum(['public', 'local']),
  taskName: z.string().nullable(),
  line: z.number().int().nullable(),
  commandType: z.string().nullable(),
  /** The command as one line (e.g. `click //button[@id="save"]`). */
  summary: z.string().nullable(),
  kind: z.enum(HEALING_KINDS),
  status: z.enum(SELECTOR_STATUSES),
  /** Similarity in the latest run and the lowest of the period (null: not measured). */
  lastScore: z.number().nullable(),
  minScore: z.number().nullable(),
  runs: z.number().int(),
  lastAt: z.string(),
  lastExecutionId: z.string(),
});
export type SelectorHealthItem = z.infer<typeof selectorHealthItemSchema>;

/** The editor asks for the selectors of the task it shows: its element commands (capture, desktop). */
export const selectorHealthLookupSchema = z.object({
  commandIds: z.array(z.string().min(1).max(100)).max(1000),
  /** `local`: the viewer's runs of their local copy count first, then public runs; `public`: public runs only. */
  workspace: z.enum(['public', 'local']).default('public'),
  days: z.number().int().min(1).max(90).default(7),
});
export type SelectorHealthLookup = z.input<typeof selectorHealthLookupSchema>;

/** A command's selector that needs attention (healthy ones are left out), for the warning on its block. */
export const commandSelectorHealthSchema = z.object({
  commandId: z.string(),
  status: z.enum(SELECTOR_STATUSES),
  kind: z.enum(HEALING_KINDS),
  lastScore: z.number().nullable(),
  minScore: z.number().nullable(),
  runs: z.number().int(),
  lastAt: z.string(),
  lastExecutionId: z.string(),
  /** Whose runs the state comes from: the viewer's local runs or public runs. */
  workspace: z.enum(['public', 'local']),
});
export type CommandSelectorHealth = z.infer<typeof commandSelectorHealthSchema>;
export const commandSelectorHealthListSchema = z.array(commandSelectorHealthSchema);

/** Element commands whose selectors the agent reports on (`task:elements`). */
export const ELEMENT_COMMAND_TYPES: readonly string[] = ['capture', 'desktop'];

export const selectorHealthReportSchema = z.object({
  summary: selectorHealthSummarySchema,
  /** The selectors that need attention (not healthy), worst first; the healthy ones are only counted in the summary. */
  items: z.array(selectorHealthItemSchema),
});
export type SelectorHealthReport = z.infer<typeof selectorHealthReportSchema>;
