import { z } from 'zod';

/**
 * The `ai` command: the agent asks the server, which calls the model set up in Settings → AI
 * (the key never leaves the server) and answers with the result.
 */
export const AI_COMMAND_EVENTS = {
  /** Agent → server (ack): `{ ok: true, model, answer }` or `{ ok: false, reason }`. */
  request: 'ai:request',
} as const;

export const AI_COMMAND_ACTIONS = ['ask', 'extract', 'classify'] as const;
export type AiCommandAction = (typeof AI_COMMAND_ACTIONS)[number];

/** `table` (rows of named columns) comes from document understanding (see dsl/documents.ts). */
export const AI_FIELD_TYPES = ['text', 'number', 'date', 'boolean', 'list', 'table'] as const;
export type AiFieldType = (typeof AI_FIELD_TYPES)[number];
export const AI_COLUMN_TYPES = ['text', 'number', 'date', 'boolean'] as const;

/** Characters of input text sent to the model (longer input is cut by the agent, with a warning). */
export const AI_MAX_INPUT_CHARS = 200_000;
/** Size of the pictures (base64 text, all together) the agent may send; the socket takes 10 MB per message. */
export const AI_MAX_IMAGE_BASE64 = 7_000_000;

export const aiCommandRequestSchema = z
  .object({
    executionId: z.string().regex(/^\d+$/),
    action: z.enum(AI_COMMAND_ACTIONS),
    /** ask: the question. */
    prompt: z.string().max(20_000).optional(),
    instructions: z.string().max(5_000).optional(),
    /** extract: the fields of the record. */
    fields: z
      .array(
        z.object({
          name: z.string().min(1).max(100),
          type: z.enum(AI_FIELD_TYPES),
          /** table: its columns. */
          columns: z.array(z.object({ name: z.string().min(1).max(100), type: z.enum(AI_COLUMN_TYPES) })).min(1).max(50).optional(),
        }),
      )
      .max(100)
      .optional(),
    /** classify: the categories to choose from. */
    categories: z.array(z.string().min(1).max(200)).max(100).optional(),
    text: z.string().max(AI_MAX_INPUT_CHARS).optional(),
    /** Name of the file the input came from (for the prompt and the audit log). */
    source: z.string().max(260).optional(),
    images: z
      .array(z.object({ contentType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']), data: z.string().max(AI_MAX_IMAGE_BASE64) }))
      // One for ai --file; up to five pages for the document command.
      .max(5)
      .optional(),
  })
  .superRefine((request, context) => {
    if (request.action === 'ask' && !request.prompt?.trim()) context.addIssue({ code: 'custom', message: 'ask needs a prompt' });
    if (request.action === 'extract' && !request.fields?.length) context.addIssue({ code: 'custom', message: 'extract needs fields' });
    if ((request.images ?? []).reduce((total, image) => total + image.data.length, 0) > AI_MAX_IMAGE_BASE64) context.addIssue({ code: 'custom', message: 'The pictures are too large together' });
    for (const field of request.fields ?? []) {
      if (field.type === 'table' && !field.columns?.length) context.addIssue({ code: 'custom', message: `${field.name}: a table field needs columns` });
    }
    if (request.action === 'classify' && (request.categories?.length ?? 0) < 2) context.addIssue({ code: 'custom', message: 'classify needs at least two categories' });
    if (request.action !== 'ask' && !request.text?.trim() && !request.images?.length) context.addIssue({ code: 'custom', message: `${request.action} needs an input or a file` });
  });
export type AiCommandRequest = z.infer<typeof aiCommandRequestSchema>;

/**
 * The answer: ask → text; extract → a record of the fields (null when not found; numbers, booleans
 * and lists typed, dates as YYYY-MM-DD); classify → `{ Label, Confidence, Reason }`.
 */
export type AiCommandAnswer = string | Record<string, unknown>;
