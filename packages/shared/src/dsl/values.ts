import type { VariableType } from '../types/enums.js';
import { isVariableReference, replaceReferences } from './references.js';

/**
 * Literal values of typed variables (`set --type:<type> --value:...`, `input --default:...`), as
 * written in the DSL and read by the agent:
 *
 * | type                 | literal                                                            |
 * |----------------------|--------------------------------------------------------------------|
 * | number               | `42`, `-3.14`                                                      |
 * | boolean              | `true`, `false`                                                    |
 * | datetime             | `now`, `2026-09-30`, `2026-09-30 14:30:00`                         |
 * | list                 | JSON array: `["a", "b", 3]`                                        |
 * | dictionary / record  | JSON object: `{"name": "Ali", "age": 30}`                          |
 * | datatable            | `{"columns": ["Name", "Age"], "rows": [["Ali", 30], ["Veli", 25]]}` |
 *
 * A lone variable reference (`$other$`) is always accepted: it is converted when the task runs.
 * References may also appear inside JSON strings (`["$first$", "b"]`) or as JSON values.
 */

export const NUMBER_LITERAL = /^-?\d+(?:\.\d+)?$/;
/** yyyy-MM-dd with an optional time (HH:mm or HH:mm:ss, `T` or a space before it). */
export const DATETIME_LITERAL = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/;

export type JsonScalar = string | number | boolean | null;

export interface DataTableLiteral {
  columns: string[];
  rows: JsonScalar[][];
}

/** Types whose value is a literal the editor can check and offer a dedicated input for. */
export const LITERAL_TYPES: readonly VariableType[] = ['string', 'number', 'boolean', 'datetime', 'list', 'dictionary', 'record', 'datatable'];

/** JSON text with references replaced by `null`, so `[$a$, 2]` parses like `[5, 2]` would. */
function parseJsonWithReferences(value: string): unknown {
  try {
    return JSON.parse(replaceReferences(value, () => 'null'));
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseListLiteral(value: string): unknown[] | null {
  const parsed = parseJsonWithReferences(value.trim());
  return Array.isArray(parsed) ? parsed : null;
}

export function parseDictionaryLiteral(value: string): Record<string, unknown> | null {
  const parsed = parseJsonWithReferences(value.trim());
  return isPlainObject(parsed) ? parsed : null;
}

const toScalar = (value: unknown): JsonScalar =>
  value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value);

/**
 * A data table literal: `{"columns": [...], "rows": [[...], ...]}` or an array of objects with
 * the same keys (`[{"Name": "Ali"}, ...]`, the form data tables are shown in). Null when invalid.
 */
export function parseDataTableLiteral(value: string): DataTableLiteral | null {
  const parsed = parseJsonWithReferences(value.trim());
  if (Array.isArray(parsed)) {
    if (!parsed.every(isPlainObject)) return null;
    const columns: string[] = [];
    for (const row of parsed) for (const key of Object.keys(row)) if (!columns.includes(key)) columns.push(key);
    return { columns, rows: parsed.map((row) => columns.map((column) => toScalar(row[column] ?? null))) };
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.columns) || !parsed.columns.every((column) => typeof column === 'string')) return null;
  const columns = parsed.columns as string[];
  if (new Set(columns.map((column) => column.toLowerCase())).size !== columns.length) return null;
  const rows = parsed.rows ?? [];
  if (!Array.isArray(rows) || !rows.every((row) => Array.isArray(row) && row.length <= columns.length)) return null;
  return { columns, rows: (rows as unknown[][]).map((row) => columns.map((_, index) => toScalar(row[index] ?? null))) };
}

const json = (value: unknown): string => JSON.stringify(value) ?? 'null';

/** `["a", "b", 3]`: one line, readable, and unquoted in the DSL. */
export function formatListLiteral(items: readonly unknown[]): string {
  return `[${items.map(json).join(', ')}]`;
}

/** `{"name": "Ali", "age": 30}` */
export function formatDictionaryLiteral(entries: Readonly<Record<string, unknown>> | ReadonlyArray<readonly [string, unknown]>): string {
  const pairs = Array.isArray(entries) ? entries : Object.entries(entries);
  return `{${pairs.map(([key, value]) => `${json(key)}: ${json(value)}`).join(', ')}}`;
}

/** `{"columns": ["Name", "Age"], "rows": [["Ali", 30], ["Veli", 25]]}` */
export function formatDataTableLiteral(table: DataTableLiteral): string {
  return `{"columns": ${formatListLiteral(table.columns)}, "rows": [${table.rows.map(formatListLiteral).join(', ')}]}`;
}

/** What is wrong with a typed variable's literal value, or null when it is fine. */
export function checkTypedValue(type: VariableType | string | undefined, value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '' || isVariableReference(trimmed)) return null;
  switch (type) {
    case 'number':
      return NUMBER_LITERAL.test(trimmed) ? null : `a number variable needs a number (e.g. 42 or 3.14) or a $variable$, got '${value}'`;
    case 'boolean':
      return trimmed === 'true' || trimmed === 'false' ? null : `a boolean variable is true or false (or a $variable$), got '${value}'`;
    case 'datetime':
      return trimmed.toLowerCase() === 'now' || DATETIME_LITERAL.test(trimmed) || !Number.isNaN(Date.parse(trimmed))
        ? null
        : `expected now or a date like 2026-09-30 14:30:00, got '${value}'`;
    case 'list':
      return parseListLiteral(trimmed) ? null : 'a list is written as a JSON array, e.g. ["a", "b", 3]';
    case 'dictionary':
    case 'record':
      return parseDictionaryLiteral(trimmed) ? null : `a ${type} is written as a JSON object, e.g. {"name": "Ali", "age": 30}`;
    case 'datatable':
      return parseDataTableLiteral(trimmed)
        ? null
        : 'a data table is written as {"columns": ["Name", "Age"], "rows": [["Ali", 30]]} (column names must be unique)';
    default:
      return null;
  }
}
