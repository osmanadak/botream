import type { Command } from '../types/commands.js';
import { findInTree } from './data-tables.js';

/**
 * The `document` command (document understanding): the agent reads scanned PDFs and pictures with
 * OCR (DocumentExecutor.cs) and asks the AI model set up in Settings → AI, through the server, to
 * pull fields and tables out of them, sort them or answer a question about them. This module holds
 * the `--fields` format (shared by `ai --action:extract`) and the check that refuses such tasks to
 * older agents.
 */

/** Agent capability for the `document` command and `:table(...)` fields of `ai --action:extract`. */
export const DOCUMENTS_CAPABILITY = 'documents';

export const DOCUMENT_ACTIONS = ['ocr', 'extract', 'classify', 'ask', 'pagecount'] as const;

/** Field types of `--fields`; `table` has columns: `Lines:table(Description, Quantity:number)`. */
export const EXTRACT_FIELD_TYPES = ['text', 'number', 'date', 'boolean', 'list', 'table'] as const;
export type ExtractFieldType = (typeof EXTRACT_FIELD_TYPES)[number];
export type ExtractColumnType = Exclude<ExtractFieldType, 'list' | 'table'>;

export interface DocumentColumn {
  name: string;
  type: ExtractColumnType;
}

export interface ExtractField {
  name: string;
  type: ExtractFieldType;
  /** Only for `table`. */
  columns?: DocumentColumn[];
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const COLUMN_TYPES: readonly ExtractColumnType[] = ['text', 'number', 'date', 'boolean'];

/** Splits at commas that are not inside parentheses. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '(') depth++;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/**
 * `InvoiceNo, Date:date, Total:number, Lines:table(Description, Quantity:number, Price:number)`:
 * the fields of an extract, or an error message. Names are identifiers and unique (case does not matter).
 */
export function parseExtractFields(text: string): { fields: ExtractField[] } | { error: string } {
  const fields: ExtractField[] = [];
  for (const part of splitTopLevel(text)) {
    const colon = part.indexOf(':');
    const name = (colon < 0 ? part : part.slice(0, colon)).trim();
    const typeText = colon < 0 ? 'text' : part.slice(colon + 1).trim();
    if (!NAME.test(name)) return { error: `'${name}' is not a valid field name (letters, digits and _; e.g. InvoiceNo)` };
    if (fields.some((field) => field.name.toLowerCase() === name.toLowerCase())) return { error: `${name} is listed twice` };
    const table = /^table\s*\((.*)\)$/is.exec(typeText);
    if (table) {
      const columns: DocumentColumn[] = [];
      for (const columnText of splitTopLevel(table[1]!)) {
        const [columnName = '', columnType = 'text'] = columnText.split(':').map((piece) => piece.trim());
        if (!NAME.test(columnName)) return { error: `${name}: '${columnName}' is not a valid column name` };
        if (!(COLUMN_TYPES as readonly string[]).includes(columnType.toLowerCase())) return { error: `${name}: unknown column type '${columnType}'. Use text, number, date or boolean` };
        if (columns.some((column) => column.name.toLowerCase() === columnName.toLowerCase())) return { error: `${name}: column ${columnName} is listed twice` };
        columns.push({ name: columnName, type: columnType.toLowerCase() as ExtractColumnType });
      }
      if (columns.length === 0) return { error: `${name}: a table needs columns, e.g. ${name}:table(Description, Amount:number)` };
      fields.push({ name, type: 'table', columns });
      continue;
    }
    const type = typeText.toLowerCase();
    if (type === 'table') return { error: `${name}: a table needs columns, e.g. ${name}:table(Description, Amount:number)` };
    if (!(EXTRACT_FIELD_TYPES as readonly string[]).includes(type)) return { error: `unknown type '${typeText}' for ${name}. Use text, number, date, boolean, list or table(...)` };
    fields.push({ name, type: type as ExtractFieldType });
  }
  return fields.length > 0 ? { fields } : { error: '--fields lists no field' };
}

/**
 * The first use of document understanding in a tree that needs an agent with
 * {@link DOCUMENTS_CAPABILITY} (the `document` command, or a table field of `ai --action:extract`), or null.
 */
export function documentNeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) => {
    if (command.type === 'document') return `document --action:${command.params.action ?? ''}`;
    if (command.type === 'ai' && command.params.action === 'extract' && /:\s*table\s*\(/i.test(command.params.fields ?? '')) return 'a table field in ai --action:extract';
    return null;
  });
}
