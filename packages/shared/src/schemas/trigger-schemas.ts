import { z } from 'zod';

// ─── Triggers ─────────────────────────────────────────────────────────
// Event triggers start a task when something happens, as schedules do at a time: a file appears
// in a folder (watched by an agent), a mail arrives (the agent checks the mailbox), an outside
// system calls the trigger's web address (webhook), someone presses a key combination on the
// agent machine, or a work queue has new items (queue, watched by the server). The event's details reach the task as its `trigger` input (a record).

export const TRIGGER_TYPES = ['file', 'mail', 'webhook', 'hotkey', 'queue'] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

/** Which input of the task receives the event's details (declare `input --name:trigger --type:record --required:false`). */
export const TRIGGER_INPUT = 'trigger';

/** Outcome of the last event: a run started, waits for a free agent, or could not start. */
export const TRIGGER_FIRE_STATUSES = ['Started', 'Queued', 'Failed'] as const;
export type TriggerFireStatus = (typeof TRIGGER_FIRE_STATUSES)[number];

export const FILE_TRIGGER_EVENTS = ['created', 'changed', 'deleted'] as const;
export const MAIL_TRIGGER_SECURITY = ['ssl', 'starttls', 'none'] as const;

const MODIFIERS = ['ctrl', 'alt', 'shift', 'win'] as const;
const HOTKEY_KEYS = /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|NUMPAD[0-9]|SPACE|ENTER|TAB|ESC|INSERT|DELETE|HOME|END|PAGEUP|PAGEDOWN|UP|DOWN|LEFT|RIGHT|PAUSE|PRINTSCREEN)$/;

/** `Ctrl+Shift+F9` → its parts, or the reason it is not a usable key combination. */
export function parseHotkey(text: string): { modifiers: string[]; key: string } | { error: string } {
  const parts = text
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return { error: 'Enter a key combination, e.g. Ctrl+Shift+F9' };
  const key = parts.at(-1)!.toUpperCase();
  const modifiers = parts.slice(0, -1).map((part) => (part.toLowerCase() === 'control' ? 'ctrl' : part.toLowerCase() === 'windows' ? 'win' : part.toLowerCase()));
  const unknown = modifiers.find((modifier) => !(MODIFIERS as readonly string[]).includes(modifier));
  if (unknown) return { error: `Unknown modifier '${unknown}': use Ctrl, Alt, Shift or Win` };
  if (new Set(modifiers).size !== modifiers.length) return { error: 'A modifier is repeated' };
  if (!HOTKEY_KEYS.test(key)) return { error: `Unknown key '${parts.at(-1)}': use a letter, a digit, F1–F24 or a named key such as Space or PageDown` };
  // A plain letter would fire while people type; function keys may stand alone.
  if (modifiers.length === 0 && !/^F\d+$|^PAUSE$|^PRINTSCREEN$/.test(key)) return { error: 'Add Ctrl, Alt, Shift or Win (only F-keys, Pause and Print Screen work alone)' };
  return { modifiers, key };
}

const fileConfigSchema = z.object({
  /** The folder on the agent machine (or a share it reaches). */
  folder: z.string({ error: 'Enter the folder to watch' }).trim().min(1, 'Enter the folder to watch').max(500),
  filter: z.string().trim().max(200).default('*.*'),
  subfolders: z.boolean().default(false),
  event: z.enum(FILE_TRIGGER_EVENTS).default('created'),
});

const mailConfigSchema = z.object({
  server: z.string({ error: 'Enter the IMAP server' }).trim().min(1, 'Enter the IMAP server').max(255),
  port: z.number().int().min(1).max(65535).default(993),
  security: z.enum(MAIL_TRIGGER_SECURITY).default('ssl'),
  /** password: the credential's user name and password. oauth2: Microsoft 365, the credential holds the app's client id and secret. */
  authType: z.enum(['password', 'oauth2']).default('password'),
  tenant: z.string().trim().max(255).optional(),
  mailbox: z.string().trim().max(255).optional(),
  vault: z.string({ error: 'Choose the vault' }).trim().min(1, 'Choose the vault').max(100),
  credential: z.string({ error: 'Choose the credential' }).trim().min(1, 'Choose the credential').max(100),
  folder: z.string().trim().min(1).max(255).default('INBOX'),
  fromContains: z.string().trim().max(255).optional(),
  subjectContains: z.string().trim().max(255).optional(),
  intervalSeconds: z.number().int().min(15).max(3600).default(60),
});

const webhookConfigSchema = z.object({});

/** Most runs a queue trigger keeps going at once (each takes items from the queue). */
export const QUEUE_TRIGGER_MAX_RUNS = 20;

const queueConfigSchema = z.object({
  /** The work queue's name, as tasks use it (--queue:Invoices). */
  queue: z.string({ error: 'Choose the queue' }).trim().min(1, 'Choose the queue').max(100),
  /** Runs at once while the queue has new items (1: one run works the queue at a time). */
  maxRuns: z.number().int().min(1).max(QUEUE_TRIGGER_MAX_RUNS).default(1),
});

const hotkeyConfigSchema = z.object({
  keys: z
    .string({ error: 'Enter a key combination' })
    .trim()
    .min(1, 'Enter a key combination')
    .max(50)
    .superRefine((keys, context) => {
      const parsed = parseHotkey(keys);
      if ('error' in parsed) context.addIssue({ code: 'custom', message: parsed.error });
    }),
});

export const triggerConfigSchemas = { file: fileConfigSchema, mail: mailConfigSchema, webhook: webhookConfigSchema, hotkey: hotkeyConfigSchema, queue: queueConfigSchema } as const;
export type FileTriggerConfig = z.infer<typeof fileConfigSchema>;
export type MailTriggerConfig = z.infer<typeof mailConfigSchema>;
export type HotkeyTriggerConfig = z.infer<typeof hotkeyConfigSchema>;
export type QueueTriggerConfig = z.infer<typeof queueConfigSchema>;
export type TriggerConfig = FileTriggerConfig | MailTriggerConfig | HotkeyTriggerConfig | QueueTriggerConfig | Record<string, never>;

/** The config of a trigger type, checked (defaults filled in); issues point at `config.<field>`. */
export function parseTriggerConfig(type: TriggerType, config: unknown): { config: TriggerConfig } | { issues: { path: string; message: string }[] } {
  const result = triggerConfigSchemas[type].safeParse(config ?? {});
  if (result.success) return { config: result.data as TriggerConfig };
  return { issues: result.error.issues.map((issue) => ({ path: ['config', ...issue.path].join('.'), message: issue.message })) };
}

/** Types an agent watches; the task runs on that agent. */
export const AGENT_TRIGGER_TYPES: readonly TriggerType[] = ['file', 'mail', 'hotkey'];

export const triggerDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.enum(TRIGGER_TYPES),
  taskId: z.number().int(),
  taskName: z.string(),
  /** file, mail, hotkey: the agent that watches and runs the task. webhook, queue: where it runs (null: any free agent). */
  agentId: z.number().int().nullable(),
  agentName: z.string().nullable(),
  agentGroupId: z.number().int().nullable(),
  agentGroupName: z.string().nullable(),
  config: z.record(z.string(), z.unknown()),
  inputs: z.record(z.string(), z.unknown()),
  isActive: z.boolean(),
  /** webhook: the address outside systems call (with the token). */
  webhookPath: z.string().nullable(),
  lastFiredAt: z.string().nullable(),
  lastStatus: z.enum(TRIGGER_FIRE_STATUSES).nullable(),
  lastMessage: z.string().nullable(),
  lastExecutionId: z.string().nullable(),
  fireCount: z.number().int(),
  /** Events waiting for a free agent. */
  queued: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type TriggerDto = z.infer<typeof triggerDtoSchema>;
export const triggerListSchema = z.array(triggerDtoSchema);

/** Returned when a webhook trigger is created or its token renewed: the token is shown this once. */
export const triggerWithTokenSchema = z.object({ trigger: triggerDtoSchema, webhookToken: z.string().nullable() });
export type TriggerWithToken = z.infer<typeof triggerWithTokenSchema>;

export const createTriggerRequestSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(100),
  type: z.enum(TRIGGER_TYPES),
  taskId: z.number().int().positive(),
  agentId: z.number().int().positive().nullable().optional(),
  agentGroupId: z.number().int().positive().nullable().optional(),
  config: z.record(z.string(), z.unknown()).default({}),
  inputs: z.record(z.string(), z.unknown()).default({}),
  isActive: z.boolean().default(true),
});
export type CreateTriggerRequest = z.input<typeof createTriggerRequestSchema>;

export const updateTriggerRequestSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  taskId: z.number().int().positive().optional(),
  agentId: z.number().int().positive().nullable().optional(),
  agentGroupId: z.number().int().positive().nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateTriggerRequest = z.input<typeof updateTriggerRequestSchema>;

// ─── Agent protocol ───────────────────────────────────────────────────

export const TRIGGER_EVENTS = {
  /** Server → agent: the triggers it watches (on connect and after every change). */
  sync: 'triggers:sync',
  /** Agent → server: a trigger's event happened (ack: { ok, status, executionId?, reason? }). */
  fire: 'trigger:fire',
  /** Agent → server: the mailbox credential of a mail trigger (ack: { ok, username, password } or { ok: false, reason }). */
  credential: 'trigger:credential',
  /** Agent → server: a watcher could not start (bad folder, mailbox refused…), shown on the Triggers page. */
  problem: 'trigger:problem',
} as const;

/** What an agent gets for each trigger it watches. */
export const agentTriggerSchema = z.object({ id: z.number().int(), type: z.enum(TRIGGER_TYPES), name: z.string(), config: z.record(z.string(), z.unknown()) });
export type AgentTrigger = z.infer<typeof agentTriggerSchema>;

/** Field of `trigger:fire` naming the event, so a repeated report (an acknowledgement lost to a timeout) starts no second run. */
export const TRIGGER_EVENT_ID_FIELD = 'eventId';

export const triggerFirePayloadSchema = z.object({
  triggerId: z.number().int().positive(),
  /** The event's details (file path, mail fields…), passed to the task's `trigger` input. */
  data: z.record(z.string(), z.unknown()),
  /** Unique per event (a GUID); sent again unchanged when the agent repeats the report. Older agents send none. */
  [TRIGGER_EVENT_ID_FIELD]: z.string().min(1).max(100).optional(),
});
export type TriggerFirePayload = z.infer<typeof triggerFirePayloadSchema>;

export const triggerProblemPayloadSchema = z.object({ triggerId: z.number().int().positive(), message: z.string().max(1000).nullable() });
