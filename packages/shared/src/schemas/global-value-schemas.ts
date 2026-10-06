import { z } from 'zod';
import { isVariableReference } from '../dsl/references.js';
import { checkTypedValue } from '../dsl/values.js';
import { RESERVED_VARIABLE_NAMES } from '../dsl/variables.js';

// ─── Global values ────────────────────────────────────────────────────
// Values every task reads as $Global.Name$ (a folder, a URL, a mail list…), kept in one place so
// changing them needs no task edits. Secrets belong in vaults, not here.

export const GLOBAL_VALUE_TYPES = ['string', 'number', 'boolean', 'datetime', 'list', 'dictionary', 'record', 'datatable'] as const;
export type GlobalValueType = (typeof GLOBAL_VALUE_TYPES)[number];

/** A field name after `$Global.`: letters, digits and underscores, not starting with a digit. */
const globalValueName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Use letters, digits and underscores, not starting with a digit (it is written $Global.Name$)')
  .refine((name) => !RESERVED_VARIABLE_NAMES.some((reserved) => reserved.toLowerCase() === name.toLowerCase()), 'This name is reserved');

/** The value as it is written in a task (`set --value`): text, a number, true/false, a date, JSON. */
const globalValueText = z.string().max(1_000_000);

export const globalValueDtoSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.enum(GLOBAL_VALUE_TYPES),
  value: z.string(),
  description: z.string().nullable(),
  updatedBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GlobalValueDto = z.infer<typeof globalValueDtoSchema>;
export const globalValueListSchema = z.array(globalValueDtoSchema);

/** The type decides which values are valid (a number for number, JSON for a list…). */
function checkValue(value: { type?: GlobalValueType; value?: string }, context: z.RefinementCtx): void {
  if (value.type === undefined || value.value === undefined) return;
  const text = value.value.trim();
  const problem = isVariableReference(text)
    ? 'A global value cannot refer to a variable: write the value itself'
    : text === '' && value.type !== 'string'
      ? `Enter a ${value.type} value`
      : checkTypedValue(value.type, value.value);
  if (problem) context.addIssue({ code: 'custom', path: ['value'], message: problem });
}

export const createGlobalValueRequestSchema = z
  .object({
    name: globalValueName,
    type: z.enum(GLOBAL_VALUE_TYPES),
    value: globalValueText,
    description: z.string().trim().max(500).optional(),
  })
  .superRefine(checkValue);
export type CreateGlobalValueRequest = z.input<typeof createGlobalValueRequestSchema>;

/** A change of type comes with its value (the old value may not fit the new type). */
export const updateGlobalValueRequestSchema = z
  .object({
    name: globalValueName.optional(),
    type: z.enum(GLOBAL_VALUE_TYPES).optional(),
    value: globalValueText.optional(),
    description: z.string().trim().max(500).nullable().optional(),
  })
  .refine((update) => update.type === undefined || update.value !== undefined, { message: 'Give the value when changing the type', path: ['value'] })
  .superRefine(checkValue);
export type UpdateGlobalValueRequest = z.input<typeof updateGlobalValueRequestSchema>;

/** What a run gets (`task:execute` globals): the values as written, converted by the agent to their type. */
export const executionGlobalValueSchema = z.object({ name: z.string(), type: z.enum(GLOBAL_VALUE_TYPES), value: z.string() });
export type ExecutionGlobalValue = z.infer<typeof executionGlobalValueSchema>;
