import {
  evaluateFormula,
  formulaSampleValue,
  formulaTokens,
  formulaValueKind,
  formulaValueToText,
  GLOBAL_VARIABLE,
  isFormula,
  SYSTEM_VARIABLE,
  SYSTEM_VARIABLE_FIELDS,
  wallClockNow,
  type DeclaredVariable,
  type FormulaResult,
  type FormulaValue,
} from '@botream/shared';
import { t } from '@/i18n';

/** Sample values of `$System$` for previews (the agent fills in the real ones when the task runs). */
function systemSample(): Record<string, unknown> {
  const now = wallClockNow();
  const samples: Record<string, unknown> = {
    Date: now,
    Year: now.getUTCFullYear(),
    Month: now.getUTCMonth() + 1,
    Day: now.getUTCDate(),
    Hour: now.getUTCHours(),
    Minute: now.getUTCMinutes(),
    Second: now.getUTCSeconds(),
    Millisecond: now.getUTCMilliseconds(),
    DayOfWeek: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][now.getUTCDay()],
    NewLine: '\n',
    Tab: '\t',
  };
  for (const field of SYSTEM_VARIABLE_FIELDS) if (!(field.name in samples)) samples[field.name] = field.type === 'number' ? 0 : field.name;
  return samples;
}

/**
 * The sample value the editor knows for a variable: its initial value (set --value, input
 * --default) when that is a plain literal, $System$, or 0 for a loop index. Undefined when the
 * user has to type one.
 */
export function knownSample(variable: DeclaredVariable | undefined): { value: unknown } | undefined {
  if (!variable) return undefined;
  if (variable.name === SYSTEM_VARIABLE && !variable.commandId) return { value: systemSample() };
  if (variable.name === GLOBAL_VARIABLE && !variable.commandId) return undefined;
  if (variable.source === 'loop index') return { value: 0 };
  const initial = variable.initialValue;
  if (initial === undefined || initial.includes('$') || isFormula(initial)) return undefined;
  if (variable.type === 'datetime' && initial.trim().toLowerCase() === 'now') return { value: wallClockNow() };
  return { value: formulaSampleValue(initial, variable.type) };
}

/** The variables a formula refers to, by name (first spelling, in order). */
export function referencedNames(formula: string): string[] {
  const names = new Map<string, string>();
  for (const token of formulaTokens(formula)) {
    if (token.kind !== 'reference') continue;
    const name = /^\$([A-Za-z_]\w*)/.exec(token.text)![1]!;
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }
  return [...names.values()];
}

export interface FormulaPreview {
  result: FormulaResult;
  /** Referenced variables without a known or typed sample value. */
  missing: string[];
}

/**
 * Calculates a formula in the browser with sample values: what the user typed for a variable
 * (`samples`, by lower-cased name), else what the editor knows about it ({@link knownSample}).
 */
export function previewFormula(formula: string, variables: readonly DeclaredVariable[], samples: ReadonlyMap<string, string> = new Map()): FormulaPreview {
  const byName = new Map(variables.map((variable) => [variable.name.toLowerCase(), variable]));
  const missing: string[] = [];
  const lookup = (name: string): { value: unknown } | undefined => {
    const key = name.toLowerCase();
    const variable = byName.get(key);
    const typed = samples.get(key);
    if (typed !== undefined && typed !== '') return { value: formulaSampleValue(typed, variable?.type) };
    return knownSample(variable);
  };
  for (const name of referencedNames(formula)) if (!lookup(name)) missing.push(name);
  return { result: evaluateFormula(formula, { variable: lookup }), missing };
}

/** A result for display: its text (quoted for text) and what kind of value it is. */
export function describeResult(value: FormulaValue): { text: string; kind: string } {
  const kind = formulaValueKind(value);
  const labels: Record<ReturnType<typeof formulaValueKind>, string> = {
    empty: t('Empty'),
    text: t('Text'),
    number: t('Number'),
    boolean: t('True/false'),
    date: t('Date'),
    list: t('List'),
    record: t('Record'),
  };
  const text = formulaValueToText(value);
  return { text: kind === 'text' ? `"${text}"` : kind === 'empty' ? '—' : text, kind: labels[kind] };
}
