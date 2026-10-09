import { z } from 'zod';

/**
 * Human tasks (the Inbox): a running task asks a person to check or complete data in a web form
 * (an invoice the ai command read, an approval), optionally next to a file, and goes on with what
 * the person entered and the button they pressed.
 */

export const HUMAN_TASK_FIELD_TYPES = ['text', 'multiline', 'number', 'date', 'boolean', 'choice'] as const;
export type HumanTaskFieldType = (typeof HUMAN_TASK_FIELD_TYPES)[number];

export const humanTaskFieldSchema = z.object({
  name: z.string(),
  type: z.enum(HUMAN_TASK_FIELD_TYPES),
  /** choice: the options. */
  options: z.array(z.string()).optional(),
  required: z.boolean(),
  readonly: z.boolean(),
});
export type HumanTaskField = z.infer<typeof humanTaskFieldSchema>;

/** Names the result record uses itself, so fields cannot have them. */
export const HUMAN_TASK_RESULT_KEYS = ['Outcome', 'CompletedBy', 'CompletedAt', 'TaskId', 'TaskStatus'] as const;

const FIELD_NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;

function splitList(text: string | undefined): string[] {
  return (text ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * The form of `humantask --fields`: `Name[:type]` entries separated by commas, where type is
 * text (default), multiline, number, date, boolean or choice(Option A|Option B).
 * `--required` and `--readonly` list field names.
 */
export function parseHumanTaskFields(spec: string, required?: string, readonly?: string): { fields: HumanTaskField[] } | { error: string } {
  const fields: HumanTaskField[] = [];
  // Commas inside choice(...) belong to the options.
  const entries: string[] = [];
  let depth = 0;
  let current = '';
  for (const character of spec) {
    if (character === '(') depth++;
    if (character === ')') depth = Math.max(0, depth - 1);
    if (character === ',' && depth === 0) {
      entries.push(current);
      current = '';
    } else current += character;
  }
  entries.push(current);
  for (const raw of entries.map((entry) => entry.trim()).filter(Boolean)) {
    const match = /^([^:]+?)\s*(?::\s*([a-z]+)\s*(?:\((.*)\))?)?$/i.exec(raw);
    if (!match) return { error: `Cannot read the field "${raw}"` };
    const name = match[1]!.trim();
    const type = (match[2] ?? 'text').toLowerCase();
    if (!FIELD_NAME.test(name)) return { error: `Field name "${name}" may contain letters, digits and _ only (it becomes $result.${name.replace(/\W/g, '')}$)` };
    if ((HUMAN_TASK_RESULT_KEYS as readonly string[]).includes(name)) return { error: `"${name}" is used by the result itself; choose another field name` };
    if (!(HUMAN_TASK_FIELD_TYPES as readonly string[]).includes(type)) return { error: `Unknown field type "${type}" of ${name}: use ${HUMAN_TASK_FIELD_TYPES.join(', ')}` };
    if (fields.some((field) => field.name.toLowerCase() === name.toLowerCase())) return { error: `Field ${name} is listed twice` };
    const options = type === 'choice' ? (match[3] ?? '').split('|').map((option) => option.trim()).filter(Boolean) : undefined;
    if (type === 'choice' && options!.length === 0) return { error: `choice field ${name} needs its options, e.g. ${name}:choice(Yes|No)` };
    if (type !== 'choice' && match[3] !== undefined) return { error: `Only choice fields take options (${name})` };
    fields.push({ name, type: type as HumanTaskFieldType, ...(options ? { options } : {}), required: false, readonly: false });
  }
  if (fields.length === 0) return { error: 'The form needs at least one field' };
  for (const [list, flag] of [
    [splitList(required), 'required'],
    [splitList(readonly), 'readonly'],
  ] as const) {
    for (const name of list) {
      const field = fields.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
      if (!field) return { error: `--${flag} names ${name}, which is not a field` };
      field[flag] = true;
    }
  }
  return { fields };
}

/**
 * The `--fields`, `--required` and `--readonly` values of a form, the reverse of
 * {@link parseHumanTaskFields}. Fields without a name are left out; lists that would be empty are undefined.
 */
export function formatHumanTaskFields(fields: readonly HumanTaskField[]): { fields: string | undefined; required: string | undefined; readonly: string | undefined } {
  const named = fields.filter((field) => field.name.trim() !== '');
  const list = (names: string[]) => (names.length > 0 ? names.join(', ') : undefined);
  return {
    fields: list(
      named.map((field) => {
        const name = field.name.trim();
        if (field.type === 'choice') return `${name}:choice(${(field.options ?? []).map((option) => option.trim()).filter(Boolean).join('|')})`;
        return field.type === 'text' ? name : `${name}:${field.type}`;
      }),
    ),
    required: list(named.filter((field) => field.required).map((field) => field.name.trim())),
    readonly: list(named.filter((field) => field.readonly).map((field) => field.name.trim())),
  };
}

/** Field values as the form keeps them: text, numbers, yyyy-MM-dd dates, booleans. */
export type HumanTaskValues = Record<string, string | number | boolean | null>;

/**
 * Checks and normalises what the person entered; read-only fields keep the task's values. Returns
 * the values or the first problem.
 */
export function checkHumanTaskValues(fields: readonly HumanTaskField[], entered: Record<string, unknown>, original: HumanTaskValues): { values: HumanTaskValues } | { error: string } {
  const values: HumanTaskValues = {};
  for (const field of fields) {
    const raw = field.readonly ? original[field.name] : entered[field.name];
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
    if (empty) {
      if (field.required && field.type !== 'boolean') return { error: `${field.name} is required` };
      values[field.name] = field.type === 'boolean' ? false : null;
      continue;
    }
    switch (field.type) {
      case 'number': {
        const number = typeof raw === 'number' ? raw : Number(String(raw).replace(',', '.'));
        if (!Number.isFinite(number)) return { error: `${field.name} must be a number` };
        values[field.name] = number;
        break;
      }
      case 'date': {
        const text = String(raw).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) return { error: `${field.name} must be a date (yyyy-MM-dd)` };
        values[field.name] = text;
        break;
      }
      case 'boolean':
        values[field.name] = raw === true || raw === 'true';
        break;
      case 'choice':
        if (!field.options!.includes(String(raw))) return { error: `${field.name} must be one of ${field.options!.join(', ')}` };
        values[field.name] = String(raw);
        break;
      default:
        values[field.name] = String(raw).slice(0, field.type === 'multiline' ? 20_000 : 2_000);
    }
  }
  return { values };
}

export const HUMAN_TASK_STATUSES = ['Open', 'Completed', 'Cancelled', 'Expired'] as const;
export type HumanTaskStatus = (typeof HUMAN_TASK_STATUSES)[number];

export const humanTaskDtoSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  description: z.string().nullable(),
  /** The task (and run) that asked. */
  taskName: z.string(),
  executionId: z.string().nullable(),
  fields: z.array(humanTaskFieldSchema),
  values: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  /** The buttons; the one pressed becomes the outcome. */
  outcomes: z.array(z.string()),
  /** User names and role names it is meant for (empty: anyone who sees the Inbox). */
  assignees: z.array(z.string()),
  status: z.enum(HUMAN_TASK_STATUSES),
  outcome: z.string().nullable(),
  attachment: z.object({ name: z.string(), contentType: z.string() }).nullable(),
  createdAt: z.string(),
  dueAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  completedBy: z.string().nullable(),
  /** The signed-in user may complete it now. */
  canComplete: z.boolean(),
});
export type HumanTaskDto = z.infer<typeof humanTaskDtoSchema>;
export const humanTaskListSchema = z.array(humanTaskDtoSchema);

export const completeHumanTaskRequestSchema = z.object({
  outcome: z.string().trim().min(1).max(100),
  values: z.record(z.string(), z.unknown()),
});
export type CompleteHumanTaskRequest = z.infer<typeof completeHumanTaskRequestSchema>;

export const HUMAN_TASK_EVENTS = {
  /** Agent → server (ack): a humantask operation of the running execution. */
  request: 'humantask:request',
} as const;

/** The largest file a human task shows next to its form. */
export const HUMAN_TASK_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const executionId = z.string().regex(/^\d+$/);
const taskId = z.number().int().positive();

/** What the agent sends for `humantask`; the server answers { ok, task } (a HumanTaskDto) or { ok: false, reason }. */
export const humanTaskRequestPayloadSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'),
    executionId,
    title: z.string().trim().min(1).max(200),
    description: z.string().max(4000).optional(),
    /** The --fields text, with --required and --readonly (parsed on the server). */
    fields: z.string().max(4000),
    required: z.string().max(2000).optional(),
    readonly: z.string().max(2000).optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    outcomes: z.array(z.string().trim().min(1).max(100)).max(10).optional(),
    assignees: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
    /** Minutes until the task expires (0 or none: it does not). */
    timeoutMinutes: z.number().min(0).max(60 * 24 * 90).optional(),
    attachment: z.object({ name: z.string().max(260), contentType: z.string().max(100), data: z.string() }).optional(),
    /** ask: the task goes away when the run ends without it. */
    cancelWithRun: z.boolean().optional(),
  }),
  z.object({ action: z.literal('get'), executionId, id: taskId }),
  z.object({ action: z.literal('cancel'), executionId, id: taskId }),
]);
export type HumanTaskRequestPayload = z.infer<typeof humanTaskRequestPayloadSchema>;
