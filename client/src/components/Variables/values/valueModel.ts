import {
  isVariableReference,
  parseDataTableLiteral,
  parseDictionaryLiteral,
  parseListLiteral,
  type JsonScalar,
  type VariableType,
} from '@botream/shared';
import { getLanguage, t } from '@/i18n';

/** Display names of the variable types (the values stay the DSL's: string, datatable…). */
const TYPE_LABELS: Readonly<Record<VariableType, string>> = {
  string: t('String'),
  number: t('Number'),
  boolean: t('Boolean'),
  window: t('Window'),
  browser: t('Browser'),
  list: t('List'),
  dictionary: t('Dictionary'),
  datatable: t('Data table'),
  datetime: t('Date time'),
  file: t('File'),
  // "Record" alone is the recorder's button (Kaydet), so the type name has its own entry.
  record: getLanguage() === 'en' ? 'Record' : t('Record (variable type)'),
  credential: t('Credential'),
};

/** The name a variable type is shown with: "Data table" for datatable. */
/** Whether a variable of type ctual fits a field that expects expected (dictionary fields take records too). */
export function variableTypeFits(expected: VariableType, actual: VariableType | undefined): boolean {
  return actual === expected || (expected === 'dictionary' && actual === 'record');
}

export function variableTypeLabel(type: VariableType): string {
  return TYPE_LABELS[type] ?? type;
}

/** What a list item, dictionary value or table cell holds. */
export type ScalarKind = 'text' | 'number' | 'boolean';

export const SCALAR_KINDS: readonly { value: ScalarKind; label: string }[] = [
  { value: 'text', label: t('Text') },
  { value: 'number', label: t('Number') },
  { value: 'boolean', label: t('Boolean') },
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

/** "1 row" / "3 rows". */
export const countRows = (count: number): string => (count === 1 ? t('1 row') : t('{count} rows', { count }));

/** "1 column" / "3 columns". */
export const countColumns = (count: number): string => (count === 1 ? t('1 column') : t('{count} columns', { count }));

/** Short description of a typed value for lists and tooltips, e.g. "3 items", "2 rows × 3 columns". */
export function describeValue(type: VariableType | undefined, value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (isVariableReference(trimmed)) return `= ${trimmed}`;
  switch (type) {
    case 'list': {
      const items = parseListLiteral(trimmed);
      return items ? (items.length === 1 ? t('1 item') : t('{count} items', { count: items.length })) : undefined;
    }
    case 'dictionary':
    case 'record': {
      const entries = parseDictionaryLiteral(trimmed);
      const count = entries ? Object.keys(entries).length : 0;
      return entries ? (count === 1 ? t('1 key') : t('{count} keys', { count })) : undefined;
    }
    case 'datatable': {
      const table = parseDataTableLiteral(trimmed);
      return table ? `${countRows(table.rows.length)} × ${countColumns(table.columns.length)}` : undefined;
    }
    default:
      return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
  }
}
