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
