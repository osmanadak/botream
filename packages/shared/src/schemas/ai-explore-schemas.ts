import { z } from 'zod';
import { recordedStepSchema } from './capture-schemas.js';

/**
 * AI exploration (the AI task generator in "explore" mode): the model drives a browser on an
 * agent step by step and every action is recorded like the recorder does, so the generated task
 * uses real, captured elements.
 */
export const EXPLORE_EVENTS = {
  /**
   * Server → agent (ack): `{ sessionId, url, screenshot? }` opens the browser; answers `{ ok, result: { step, snapshot, screenshot? } }`
   * (screenshot: a base64 JPEG of the window with the element numbers drawn on it).
   */
  start: 'explore:start',
  /** Server → agent (ack): `{ sessionId, action }` (action.screenshot as on start); answers `{ ok, result: { step?, error?, snapshot, screenshot? } }`. */
  act: 'explore:act',
  /** Server → agent: `{ sessionId }` closes the browser. */
  end: 'explore:end',
} as const;

/** Agents that can explore announce this capability (the tray app; not the Windows service). */
export const EXPLORE_CAPABILITY = 'explore';

export const EXPLORE_MAX_STEPS = 60;

/** Labels of elements whose click cannot be undone: the person approves them first (English and Turkish). */
export const RISKY_LABEL = /(?<!\p{L})(delete|remove|send|submit|approve|confirm|pay|transfer|purchase|buy|order now|place order|sign|publish|sil|kald[ıi]r|g[öo]nder|onayla|[öo]de|sat[ıi]n al|imzala|yay[ıi]nla)/iu;

export const startExploreRequestSchema = z.object({
  prompt: z.string().trim().min(1, 'Describe what the task should do').max(4000),
  url: z.string().trim().url('Enter the address to start at, e.g. https://shop.example.com').refine((url) => /^https?:\/\//i.test(url), 'Use an http or https address'),
  agentId: z.number().int().positive().optional(),
  maxSteps: z.number().int().min(5).max(EXPLORE_MAX_STEPS).default(40),
});
export type StartExploreRequest = z.input<typeof startExploreRequestSchema>;

export const EXPLORE_STATUSES = ['running', 'waiting', 'done', 'failed', 'stopped'] as const;
export type ExploreStatus = (typeof EXPLORE_STATUSES)[number];

export const exploreLogEntrySchema = z.object({
  at: z.string(),
  kind: z.enum(['thought', 'action', 'problem', 'info']),
  text: z.string(),
});
export type ExploreLogEntry = z.infer<typeof exploreLogEntrySchema>;

/** What the person must decide before the exploration goes on. */
export const exploreQuestionSchema = z.object({
  /** approve: a click that cannot be undone; login: log in by hand; ask: the model needs the person. */
  kind: z.enum(['approve', 'login', 'ask']),
  text: z.string(),
});
export type ExploreQuestion = z.infer<typeof exploreQuestionSchema>;

export const exploreSessionSchema = z.object({
  id: z.string(),
  status: z.enum(EXPLORE_STATUSES),
  agentName: z.string(),
  url: z.string().nullable(),
  title: z.string().nullable(),
  /** Model turns taken, out of maxSteps. */
  turns: z.number().int(),
  maxSteps: z.number().int(),
  log: z.array(exploreLogEntrySchema),
  question: exploreQuestionSchema.nullable(),
  /** When done or stopped: the recorded steps (recordingToCommands turns them into commands) and the model's summary. */
  result: z.object({ steps: z.array(recordedStepSchema), summary: z.string() }).nullable(),
  message: z.string().nullable(),
});
export type ExploreSessionDto = z.infer<typeof exploreSessionSchema>;

export const exploreAnswerSchema = z.object({
  /** approve / skip (record without clicking) for approve; continue / stop for login and ask. */
  decision: z.enum(['approve', 'skip', 'continue', 'stop']),
  /** ask: what the person answers (optional). */
  text: z.string().max(1000).optional(),
});
export type ExploreAnswer = z.infer<typeof exploreAnswerSchema>;
