import {
  isVariableReference,
  parseDataTableLiteral,
  parseDictionaryLiteral,
  parseListLiteral,
  type JsonScalar,
  type VariableType,
} from '@task1/shared';

/** What a list item, dictionary value or table cell holds. */
export type ScalarKind = 'text' | 'number' | 'boolean';

export const SCALAR_KINDS: readonly { value: ScalarKind; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'Boolean' },
];

let nextId = 0;
/** Stable React keys for rows the user adds, moves and removes. */
export const rowId = (): string => `row-${++nextId}`;

export function isScalar(value: unknown): value is JsonScalar {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}

export function kindOf(value: JsonScalar): ScalarKind {
  return typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'boolean' : 'text';
}

/** The kind most values of a table column have (empty cells do not count). */
export function columnKind(values: readonly JsonScalar[]): ScalarKind {
  const present = values.filter((value) => value !== null && value !== '');
  if (present.length > 0 && present.every((value) => typeof value === 'number')) return 'number';
  if (present.length > 0 && present.every((value) => typeof value === 'boolean')) return 'boolean';
  return 'text';
}

/** Keeps a value when switching its kind where that makes sense ("42" → 42), else empties it. */
export function coerce(value: JsonScalar, kind: ScalarKind): JsonScalar {
  switch (kind) {
    case 'text':
      return value === null ? '' : String(value);
    case 'number': {
      const number = typeof value === 'number' ? value : Number(value);
      return value !== null && value !== '' && Number.isFinite(number) ? number : null;
    }
    case 'boolean':
      return value === true || value === 'true' ? true : value === false || value === 'false' ? false : null;
  }
}

/** Only flat values fit the visual editors; anything nested is edited as JSON text. */
export function allScalars(values: readonly unknown[]): values is JsonScalar[] {
  return values.every(isScalar);
}

/** Short description of a typed value for lists and tooltips, e.g. "3 items", "2 rows × 3 columns". */
export function describeValue(type: VariableType | undefined, value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (isVariableReference(trimmed)) return `= ${trimmed}`;
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  switch (type) {
    case 'list': {
      const items = parseListLiteral(trimmed);
      return items ? plural(items.length, 'item') : undefined;
    }
    case 'dictionary':
    case 'record': {
      const entries = parseDictionaryLiteral(trimmed);
      return entries ? plural(Object.keys(entries).length, 'key') : undefined;
    }
    case 'datatable': {
      const table = parseDataTableLiteral(trimmed);
      return table ? `${plural(table.rows.length, 'row')} × ${plural(table.columns.length, 'column')}` : undefined;
    }
    default:
      return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
  }
}
