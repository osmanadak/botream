import { z } from 'zod';

/**
 * Task documentation: the parts people write (a technical description and developer notes, in
 * Markdown) and a technical summary generated on every request from the task's current commands,
 * so the document always follows the task. The same structure feeds the documentation window and
 * the PDF report.
 */

/** Which commands the summary is generated from: the published version, or the user's local copy. */
export const DOCUMENTATION_SOURCES = ['published', 'local'] as const;
export type DocumentationSource = (typeof DOCUMENTATION_SOURCES)[number];

/** Languages of the PDF report's labels and of the AI's rewrite. */
export const DOCUMENTATION_LANGUAGES = ['en', 'tr'] as const;
export type DocumentationLanguage = (typeof DOCUMENTATION_LANGUAGES)[number];

/** Longest written part accepted (characters of Markdown). */
export const DOCUMENTATION_TEXT_LIMIT = 100_000;

// ─── Generated technical summary ─────────────────────────────────────

/** One line of the flow outline: a command or a clause (else, catch, case…), indented by depth. */
export const flowLineSchema = z.object({
  depth: z.number().int(),
  /** DSL keyword: a command (`if`, `browser`) or a clause (`else`, `catch`, `case`). */
  keyword: z.string(),
  /** The command's action or type, when it has one (e.g. `open` of browser --action:open). */
  variant: z.string().nullable(),
  /** One-line description of what it does (secrets left out). */
  summary: z.string(),
  kind: z.enum(['command', 'block', 'clause']),
  disabled: z.boolean(),
});
export type FlowLine = z.infer<typeof flowLineSchema>;

export const documentedInputSchema = z.object({
  name: z.string(),
  type: z.string(),
  defaultValue: z.string().nullable(),
  required: z.boolean(),
});
export type DocumentedInput = z.infer<typeof documentedInputSchema>;

export const documentedOutputSchema = z.object({
  name: z.string(),
  type: z.string(),
});

export const documentedVariableSchema = z.object({
  name: z.string(),
  type: z.string().nullable(),
  /** Where it is declared, e.g. "set", "loop", "browser output". */
  source: z.string(),
  initialValue: z.string().nullable(),
});
export type DocumentedVariable = z.infer<typeof documentedVariableSchema>;

export const documentedApplicationSchema = z.object({
  /** open/attach (window), variable (set --type:window), program (run), sap (SAP Logon connection). */
  kind: z.enum(['open', 'attach', 'variable', 'program', 'sap']),
  /** The window variable the task uses it through, when there is one. */
  variable: z.string().nullable(),
  title: z.string().nullable(),
  path: z.string().nullable(),
});
export type DocumentedApplication = z.infer<typeof documentedApplicationSchema>;

export const documentedUrlSchema = z.object({
  url: z.string(),
  /** browser (pages opened) or restapi (HTTP requests). */
  command: z.enum(['browser', 'restapi']),
});

export const documentedPathSchema = z.object({
  path: z.string(),
  kind: z.enum(['file', 'folder']),
  /** Commands that use it, e.g. "excel open", "file copy". */
  usedBy: z.array(z.string()),
});
export type DocumentedPath = z.infer<typeof documentedPathSchema>;

export const documentedDatabaseSchema = z.object({
  session: z.string(),
  provider: z.string().nullable(),
  /** The server (or SQLite file) named in the connection string; never the user or password. */
  server: z.string().nullable(),
  database: z.string().nullable(),
  /** The connection string comes from a variable or global value (its name). */
  fromVariable: z.string().nullable(),
});

export const documentedMailAccountSchema = z.object({
  server: z.string().nullable(),
  port: z.string().nullable(),
  vault: z.string().nullable(),
  /** The credential's name (or the credential variable); never the user name or password. */
  credential: z.string().nullable(),
  actions: z.array(z.string()),
});

export const documentedCredentialSchema = z.object({
  vault: z.string().nullable(),
  credential: z.string().nullable(),
  usedBy: z.array(z.string()),
});

export const documentedTaskCallSchema = z.object({
  name: z.string(),
  /** runtask (calls it and waits), stoptask, pausetask, resumetask. */
  command: z.string(),
});

export const documentedQueueSchema = z.object({ name: z.string(), actions: z.array(z.string()) });

export const documentedHumanTaskSchema = z.object({ title: z.string(), action: z.string(), fields: z.string().nullable() });

export const documentedAiUseSchema = z.object({ action: z.string(), summary: z.string() });

export const documentedErrorHandlingSchema = z.object({
  /** try, retry (block), onerror, continue (--onerror:continue), commandretry (--retry on a command), throw. */
  kind: z.enum(['try', 'retry', 'onerror', 'continue', 'commandretry', 'throw']),
  text: z.string(),
});
export type DocumentedErrorHandling = z.infer<typeof documentedErrorHandlingSchema>;

export const commandStatisticsSchema = z.object({
  /** Every command and clause line, disabled ones included. */
  commands: z.number().int(),
  blocks: z.number().int(),
  disabled: z.number().int(),
  /** Deepest nesting (0: no blocks). */
  maxDepth: z.number().int(),
  byCategory: z.array(z.object({ category: z.string(), count: z.number().int() })),
});

export const technicalSummarySchema = z.object({
  purpose: z.object({
    /** Top-level steps (step --description), in order. */
    steps: z.array(z.string()),
    /** Comments at the start of the task, before its first command. */
    comments: z.array(z.string()),
  }),
  inputs: z.array(documentedInputSchema),
  outputs: z.array(documentedOutputSchema),
  variables: z.array(documentedVariableSchema),
  flow: z.array(flowLineSchema),
  /** The outline stops after this many lines; true when the task has more. */
  flowTruncated: z.boolean(),
  applications: z.array(documentedApplicationSchema),
  urls: z.array(documentedUrlSchema),
  paths: z.array(documentedPathSchema),
  databases: z.array(documentedDatabaseSchema),
  mailAccounts: z.array(documentedMailAccountSchema),
  credentials: z.array(documentedCredentialSchema),
  calledTasks: z.array(documentedTaskCallSchema),
  queues: z.array(documentedQueueSchema),
  humanTasks: z.array(documentedHumanTaskSchema),
  aiUses: z.array(documentedAiUseSchema),
  errorHandling: z.array(documentedErrorHandlingSchema),
  statistics: commandStatisticsSchema,
});
export type TechnicalSummary = z.infer<typeof technicalSummarySchema>;

// ─── Documentation DTO ───────────────────────────────────────────────

export const documentationScheduleSchema = z.object({
  name: z.string(),
  cronExpression: z.string(),
  isActive: z.boolean(),
  nextRunAt: z.string().nullable(),
  /** The agent or agent group it runs on; null: any free agent. */
  target: z.string().nullable(),
});

export const documentationTriggerSchema = z.object({
  name: z.string(),
  /** file, mail, webhook or hotkey. */
  type: z.string(),
  isActive: z.boolean(),
  target: z.string().nullable(),
});

export const documentationVersionSchema = z.object({
  versionNumber: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
  notes: z.string().nullable(),
});

export const documentationRunStatsSchema = z.object({
  /** Runs of the published versions looked at (the latest ones, at most 100). */
  total: z.number().int(),
  completed: z.number().int(),
  failed: z.number().int(),
  /** Completed of the finished runs, 0–100; null without finished runs. */
  successRate: z.number().nullable(),
  lastRunAt: z.string().nullable(),
  lastStatus: z.string().nullable(),
});

export const taskDocumentationDtoSchema = z.object({
  taskId: z.number().int(),
  name: z.string(),
  /** Folder path, e.g. "Finance/Invoices"; empty outside folders. */
  folderPath: z.string(),
  description: z.string().nullable(),
  source: z.enum(DOCUMENTATION_SOURCES),
  /** The version the summary was generated from (the local copy's base version for local); null when never pushed. */
  versionNumber: z.number().int().nullable(),
  /** The latest published version. */
  currentVersionNumber: z.number().int().nullable(),
  /** The local copy was changed after its base version (the summary shows changes not published yet). */
  localModified: z.boolean(),
  /** The user has a local copy (pulled or cloned) to generate from. */
  hasLocalCopy: z.boolean(),
  generatedAt: z.string(),
  technicalDescription: z.string(),
  developerNotes: z.string(),
  /** Task version current when the written parts were last saved; null when never saved (or before the first push). */
  documentationVersion: z.number().int().nullable(),
  documentationUpdatedBy: z.string().nullable(),
  documentationUpdatedAt: z.string().nullable(),
  /** The user may change the written parts (tasks.edit). */
  canEdit: z.boolean(),
  /** An AI model is set up (Settings → AI), so Improve with AI can work. */
  aiAvailable: z.boolean(),
  summary: technicalSummarySchema,
  schedules: z.array(documentationScheduleSchema),
  triggers: z.array(documentationTriggerSchema),
  versions: z.array(documentationVersionSchema),
  runs: documentationRunStatsSchema,
});
export type TaskDocumentationDto = z.infer<typeof taskDocumentationDtoSchema>;

export const documentationQuerySchema = z.object({
  source: z.enum(DOCUMENTATION_SOURCES).default('published'),
});

export const documentationPdfQuerySchema = documentationQuerySchema.extend({
  lang: z.enum(DOCUMENTATION_LANGUAGES).default('en'),
});

const writtenText = z.string().max(DOCUMENTATION_TEXT_LIMIT, `At most ${DOCUMENTATION_TEXT_LIMIT} characters`);

export const updateTaskDocumentationRequestSchema = z.object({
  technicalDescription: writtenText,
  developerNotes: writtenText,
});
export type UpdateTaskDocumentationRequest = z.infer<typeof updateTaskDocumentationRequestSchema>;

/** Improve with AI: the texts as they are in the editors now (saved or not). */
export const improveDocumentationRequestSchema = z.object({
  source: z.enum(DOCUMENTATION_SOURCES).default('published'),
  language: z.enum(DOCUMENTATION_LANGUAGES).default('en'),
  technicalDescription: writtenText.default(''),
  developerNotes: writtenText.default(''),
});
export type ImproveDocumentationRequest = z.input<typeof improveDocumentationRequestSchema>;

export const improveDocumentationResponseSchema = z.object({
  technicalDescription: z.string(),
  developerNotes: z.string(),
  model: z.string(),
});
export type ImproveDocumentationResponse = z.infer<typeof improveDocumentationResponseSchema>;
