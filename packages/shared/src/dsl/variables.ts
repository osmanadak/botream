import type { ClauseName, Command, CommandClause, CommandName, CommandParams, SessionKind } from '../types/commands.js';
import type { VariableType } from '../types/enums.js';
import { VARIABLE_TYPES } from '../constants/index.js';
import { getSpecParams, specFor } from './command-definitions.js';
import { referenceTo, replaceReferences } from './references.js';
import { parseExtractColumns } from './web-extract.js';
import { parseExtractFields } from './documents.js';
import { joinedColumns, parseJoinKeys, parseTableAggregates, splitColumnList } from './data-tables.js';

export interface DeclaredVariable {
  name: string;
  /** Known type, when it can be inferred from the declaration. */
  type?: VariableType;
  /** Where the variable comes from, e.g. "set", "input", "loop", "browser output". */
  source: string;
  /** Command that first declares the variable (absent for built-ins such as $System$). */
  commandId?: string;
  /** Initial value as written (set --value, input --default), when declared with one. */
  initialValue?: string;
  /** Fields of a record the variable is known to hold (e.g. a file of loop --type:eachfile). */
  fields?: string[];
  /** Columns of a datatable the variable is known to hold (e.g. capture --action:extract --columns). */
  columns?: string[];
}

const LOOP_VARIABLE_TYPES: Partial<Record<string, VariableType>> = {
  range: 'number',
  excelrows: 'record',
  datatable: 'record',
  eachfile: 'record',
  eachfolder: 'record',
  queue: 'record',
  mail: 'record',
};

/** `variable --action:<action> --output:x`: the type of x, when the action always gives the same type. */
const VARIABLE_ACTION_TYPES: Partial<Record<string, VariableType>> = {
  split: 'list',
  regex: 'list',
  keys: 'list',
  values: 'list',
  columns: 'list',
  getcolumn: 'list',
  tostring: 'string',
  tonumber: 'number',
  toboolean: 'boolean',
  todatetime: 'datetime',
  isempty: 'boolean',
  isnumber: 'boolean',
  lastindexof: 'number',
  floor: 'number',
  ceiling: 'number',
  truncate: 'number',
  sqrt: 'number',
  power: 'number',
  titlecase: 'string',
  between: 'string',
  base64encode: 'string',
  base64decode: 'string',
  urlencode: 'string',
  urldecode: 'string',
  hash: 'string',
  repeat: 'string',
  length: 'number',
  count: 'number',
  indexof: 'number',
  rowcount: 'number',
  columncount: 'number',
  random: 'number',
  datediff: 'number',
  getpart: 'number',
  now: 'datetime',
  parse: 'datetime',
  getrow: 'record',
  filter: 'datatable',
  distinct: 'datatable',
  groupby: 'datatable',
  aggregate: 'number',
  regexmatch: 'boolean',
  startswith: 'boolean',
  endswith: 'boolean',
  containskey: 'boolean',
};

/** `<command> --action:<action> --output:x`: the type of x, for commands whose actions always give the same type. */
const ACTION_OUTPUT_TYPES: Partial<Record<CommandName, Partial<Record<string, VariableType>>>> = {
  variable: VARIABLE_ACTION_TYPES,
  browser: { open: 'browser', gettabs: 'list', getcookies: 'list', getlastdialog: 'string', getcurrenturl: 'string', gettitle: 'string' },
  capture: { download: 'string', gettable: 'datatable', extract: 'datatable', gettext: 'string', getattribute: 'string', exists: 'boolean' },
  excel: { find: 'list', readrange: 'datatable', readrow: 'list', readcolumn: 'list', getrowcount: 'number', getcolumncount: 'number', getsheets: 'list' },
  window: { open: 'window', attach: 'window', exists: 'boolean', list: 'list' },
  desktop: { exists: 'boolean', getchildren: 'list' },
  image: { find: 'record', exists: 'boolean' },
  sap: { gettext: 'string', exists: 'boolean', gettable: 'datatable', getstatusbar: 'record', windowtitle: 'string' },
  database: { query: 'datatable', execute: 'number', callprocedure: 'datatable' },
  json: { todatatable: 'datatable', count: 'number', keys: 'list', stringify: 'string' },
  xml: { getvalue: 'string', getattribute: 'string', getnodes: 'list', count: 'number', getxml: 'string' },
  csv: { read: 'datatable' },
  pdf: { gettext: 'string', getpagecount: 'number', getinfo: 'record', split: 'list' },
  zip: { list: 'list' },
  clipboard: { gettext: 'string' },
  mouse: { getposition: 'record' },
  process: { exists: 'boolean', kill: 'number', list: 'list' },
  mail: { read: 'list', saveattachments: 'list', count: 'number', folders: 'list' },
  file: { exists: 'boolean', getinfo: 'record', read: 'string', tobase64: 'string' },
  folder: { exists: 'boolean', getinfo: 'record', listfiles: 'list', listfolders: 'list' },
  queue: { add: 'string', next: 'record', count: 'number' },
  humantask: { ask: 'record', create: 'number', wait: 'record', get: 'record' },
  ocr: { read: 'string', readlines: 'list', find: 'record', languages: 'list' },
  ai: { ask: 'string', extract: 'record', classify: 'record' },
  document: { ocr: 'string', extract: 'record', classify: 'record', ask: 'string', pagecount: 'number' },
};

/** Commands whose --output always has the same type, whatever the action. */
const COMMAND_OUTPUT_TYPES: Partial<Record<CommandName, VariableType>> = {
  // wait --output: true when the wait succeeded, false on timeout.
  wait: 'boolean',
  messagebox: 'string',
  stoptask: 'number',
  pausetask: 'number',
  resumetask: 'number',
};

/** The typed data commands and the type they work on (and mostly give back). */
const DATA_COMMAND_TYPES: Partial<Record<CommandName, VariableType>> = {
  string: 'string',
  number: 'number',
  boolean: 'boolean',
  list: 'list',
  dictionary: 'dictionary',
  datetime: 'datetime',
  datatable: 'datatable',
};

/** Typed data command actions whose result is not of the command's type (beyond VARIABLE_ACTION_TYPES). */
const DATA_ACTION_TYPES: Partial<Record<string, VariableType>> = { ...VARIABLE_ACTION_TYPES, join: 'string', format: 'string', contains: 'boolean' };

/** Typed data command actions that give an item or cell of any type. */
const DATA_ACTIONS_OF_ANY_TYPE = new Set(['getat', 'getvalue', 'getcell']);

/** Known type of a command's --output. */
function outputType(command: Command): VariableType | undefined {
  const { action } = command.params;
  // Data table operations: a join gives a table (a list join text), a lookup without --return the whole row.
  if (command.type === 'datatable' || command.type === 'variable') {
    if (action === 'join' && (command.type === 'datatable' || command.params.with !== undefined)) return 'datatable';
    if (action === 'lookup') return command.params.return?.trim() ? undefined : 'record';
  }
  // excel readrange: a data table, or a list of rows without a header row.
  if (command.type === 'excel' && action === 'readrange' && command.params.header === 'false') return 'list';
  const dataType = DATA_COMMAND_TYPES[command.type];
  if (dataType) return !action || DATA_ACTIONS_OF_ANY_TYPE.has(action) ? undefined : (DATA_ACTION_TYPES[action] ?? dataType);
  if (command.type === 'restapi') return 'record';
  if (command.type === 'prompt') return command.params.type === 'number' ? 'number' : 'string';
  if (command.type === 'screenshot') return 'string';
  const fixed = COMMAND_OUTPUT_TYPES[command.type];
  if (fixed) return fixed;
  return action ? ACTION_OUTPUT_TYPES[command.type]?.[action] : undefined;
}

/**
 * The type of the variable a command (or clause) fills through one of its params, when it is
 * always the same: the loop variable and --index, --output, catch and onerror targets and
 * --errorto. Variable pickers list variables of that type and new variables get it.
 */
export function filledVariableType(command: Pick<Command, 'type' | 'params'> | Pick<CommandClause, 'type' | 'params'>, param: string): VariableType | undefined {
  const p = command.params;
  switch (command.type) {
    case 'loop':
      if (param === 'variable') return p.type ? LOOP_VARIABLE_TYPES[p.type] : undefined;
      if (param === 'index') return 'number';
      break;
    case 'catch':
      return param === 'error' ? 'record' : param === 'errormessage' ? 'string' : param === 'errorline' ? 'number' : undefined;
    case 'onerror':
      if (param === 'error') return 'record';
      break;
  }
  if (param === 'errorto') return 'record';
  if (param === 'output') return outputType(command as Command);
  return undefined;
}

function asVariableType(value: string | undefined): VariableType | undefined {
  return value && (VARIABLE_TYPES as readonly string[]).includes(value) ? (value as VariableType) : undefined;
}

// ─── What is inside a variable (for $var.Field$ / $list[0]$ pickers) ───

const FILE_FIELDS = ['Name', 'NameWithoutExtension', 'Extension', 'Path', 'Directory', 'Size', 'CreatedDate', 'ModifiedDate'];
const FOLDER_FIELDS = ['Name', 'Path', 'Parent', 'FileCount', 'CreatedDate'];
const PDF_INFO_FIELDS = ['PageCount', 'Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer', 'CreatedDate', 'ModifiedDate', 'IsEncrypted'];
const MOUSE_POSITION_FIELDS = ['X', 'Y'];
/** A work item as `queue --action:next` and `loop --type:queue` give it (Found is false for an empty queue). */
const WORK_ITEM_FIELDS = ['Found', 'Id', 'Reference', 'Data', 'Attempt', 'Priority', 'Status'];
/** A message as `mail --action:read` lists it and `loop --type:mail` gives it. */
const MAIL_MESSAGE_FIELDS = ['Id', 'From', 'FromName', 'To', 'Cc', 'Subject', 'Date', 'Body', 'HtmlBody', 'IsRead', 'Attachments'];
const OCR_POSITION_FIELDS = ['Found', 'Text', 'X', 'Y', 'Width', 'Height', 'CenterX', 'CenterY'];
const IMAGE_MATCH_FIELDS = ['Found', 'X', 'Y', 'Width', 'Height', 'CenterX', 'CenterY', 'Similarity'];
const SAP_STATUS_FIELDS = ['Type', 'Text'];
const AI_CLASSIFY_FIELDS = ['Label', 'Confidence', 'Reason'];
/** The record fields of `ai --action:extract --fields:`Name, Total:number`: the names before any type. */
function aiFieldNames(fields: string | undefined): string[] {
  if (!fields || fields.includes('$')) return [];
  const parsed = parseExtractFields(fields);
  if ('fields' in parsed) return parsed.fields.map((field) => field.name);
  // Only the valid names of a list with a mistake (commas inside table(...) separate columns, not fields).
  return fields
    .replace(/\([^)]*\)/g, '')
    .split(',')
    .map((field) => field.split(':')[0]!.trim())
    .filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
}
const REST_FIELDS = ['StatusCode', 'IsSuccess', 'Body', 'Json', 'Headers', 'ContentType', 'ElapsedMs', 'File'];
/** The record `catch --error:name` fills. */
export const ERROR_FIELDS = ['Message', 'Type', 'CommandLine', 'CommandType', 'Timestamp'];

/** The built-in variable every task has (like Automation Anywhere's system variables): `$System.Date$`. */
export const SYSTEM_VARIABLE = 'System';

/** The fields of `$System$`, read when they are used (so `$System.Date$` is always the current time). */
export const SYSTEM_VARIABLE_FIELDS: readonly { name: string; type: VariableType; description: string }[] = [
  { name: 'Date', type: 'datetime', description: 'Now: the current date and time' },
  { name: 'Year', type: 'number', description: 'The current year, e.g. 2026' },
  { name: 'Month', type: 'number', description: 'The current month, 1 to 12' },
  { name: 'Day', type: 'number', description: 'The current day of the month, 1 to 31' },
  { name: 'Hour', type: 'number', description: 'The current hour, 0 to 23' },
  { name: 'Minute', type: 'number', description: 'The current minute, 0 to 59' },
  { name: 'Second', type: 'number', description: 'The current second, 0 to 59' },
  { name: 'Millisecond', type: 'number', description: 'The current millisecond, 0 to 999' },
  { name: 'DayOfWeek', type: 'string', description: 'The day of the week in English, e.g. Monday' },
  { name: 'Machine', type: 'string', description: 'The name of the computer the task runs on' },
  { name: 'UserName', type: 'string', description: 'The Windows user the agent runs as' },
  { name: 'Domain', type: 'string', description: 'The Windows domain (or the computer name when there is none)' },
  { name: 'OSName', type: 'string', description: 'The Windows edition and version, e.g. Windows 11 Pro 24H2' },
  { name: 'CPUUsage', type: 'number', description: 'Processor use of the whole computer, in percent' },
  { name: 'RAMUsage', type: 'number', description: 'Memory in use on the computer, in percent' },
  { name: 'TotalRAM', type: 'number', description: 'Memory of the computer, in MB' },
  { name: 'AvailableRAM', type: 'number', description: 'Free memory of the computer, in MB' },
  { name: 'Clipboard', type: 'string', description: 'The text on the clipboard' },
  { name: 'TempFolder', type: 'string', description: 'The temporary folder of the agent user' },
  { name: 'DesktopFolder', type: 'string', description: 'The desktop folder of the agent user' },
  { name: 'DocumentsFolder', type: 'string', description: 'The Documents folder of the agent user' },
  { name: 'DownloadsFolder', type: 'string', description: 'The Downloads folder of the agent user' },
  { name: 'TaskName', type: 'string', description: 'The name of the running task (a called task sees its own name)' },
  { name: 'ExecutionId', type: 'string', description: 'The id of the run, as in the execution history' },
  { name: 'AgentName', type: 'string', description: 'The name of the agent running the task' },
  { name: 'NewLine', type: 'string', description: 'A line break' },
  { name: 'Tab', type: 'string', description: 'A tab character' },
];
const SYSTEM_FIELDS = SYSTEM_VARIABLE_FIELDS.map((field) => field.name);

/**
 * The built-in variable that holds the platform's global values (Global values page), like
 * Automation Anywhere's global values or UiPath's assets: `$Global.InvoiceFolder$`. The agent
 * gets the values when the run starts.
 */
export const GLOBAL_VARIABLE = 'Global';

/** Names a task may not give its own variables: the built-ins. */
export const RESERVED_VARIABLE_NAMES: readonly string[] = [SYSTEM_VARIABLE, GLOBAL_VARIABLE];

export interface CollectVariablesOptions {
  /** The names of the global values, offered as the fields of `$Global$`. */
  globals?: readonly string[];
}
const WINDOW_FIELDS = ['Title', 'Path', 'ProcessId', 'X', 'Y', 'Width', 'Height', 'IsMinimized', 'IsMaximized', 'Handle'];
const CREDENTIAL_FIELDS = ['Username', 'Password'];

/**
 * How a variable's parts are addressed: a list item (`$list[0]$`), a key or field
 * (`$record.Name$`), a table cell (`$table[0].Name$`), or nothing (plain values).
 */
export type VariableShape = 'list' | 'keyed' | 'table' | 'text' | 'value';

export interface VariableParts {
  shape: VariableShape;
  /** Keys, fields or columns known from the declaration (more may exist at run time). */
  keys: string[];
}

function literalKeys(type: VariableType | undefined, value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (type === 'datatable') {
      if (Array.isArray(parsed)) return [...new Set(parsed.flatMap((row) => (row && typeof row === 'object' ? Object.keys(row) : [])))];
      const columns = (parsed as { columns?: unknown } | null)?.columns;
      return Array.isArray(columns) ? columns.filter((column): column is string => typeof column === 'string') : [];
    }
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? Object.keys(parsed) : [];
  } catch {
    return [];
  }
}

/** The known columns of a data table variable, named as `sales` or `$sales$` (empty when unknown). */
function knownColumns(found: ReadonlyMap<string, DeclaredVariable>, reference: string | undefined): string[] {
  const name = /^\$?([A-Za-z_][A-Za-z0-9_]*)\$?$/.exec(reference?.trim() ?? '')?.[1];
  const table = name ? found.get(name) : undefined;
  return table?.type === 'datatable' ? (table.columns ?? literalKeys('datatable', table.initialValue)) : [];
}

/**
 * The columns a data table operation gives (filter, sort, distinct keep them; join adds the other
 * table's; groupby has the group columns and the calculations; addcolumn adds one), recorded on the
 * variable that receives the result; lookup without --return gives a row with the table's columns.
 */
function trackTableColumns(command: Command, found: Map<string, DeclaredVariable>): void {
  const p = command.params;
  const source = knownColumns(found, p.name);
  const target = found.get(p.output ?? p.name ?? '');
  if (!target) return;
  let columns: string[] | undefined;
  switch (p.action) {
    case 'filter':
    case 'sort':
    case 'reverse':
    case 'distinct':
      columns = source;
      break;
    case 'join': {
      const keys = parseJoinKeys(p.on);
      if (p.with !== undefined && 'keys' in keys) columns = joinedColumns(source, knownColumns(found, p.with), keys.keys);
      break;
    }
    case 'groupby': {
      const aggregates = parseTableAggregates(p.aggregates);
      columns = [...splitColumnList(p.columns), ...('aggregates' in aggregates ? aggregates.aggregates.map((aggregate) => aggregate.name) : [])];
      break;
    }
    case 'addcolumn':
      // In place: the table now has the new column too.
      if (p.column?.trim() && !p.column.includes('$') && !source.some((column) => column.toLowerCase() === p.column!.trim().toLowerCase())) {
        target.columns = [...source, p.column.trim()];
      }
      return;
    case 'lookup':
      if (!p.return?.trim() && p.output && source.length > 0 && !target.fields) target.fields = source;
      return;
    default:
      return;
  }
  if (columns && columns.length > 0 && !target.columns && target.type === 'datatable') target.columns = columns;
}

/** What can be picked inside a variable, from its type and where it comes from. */
export function variableParts(variable: DeclaredVariable): VariableParts {
  const identifiers = (keys: string[]) => keys.filter((key) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key));
  if (variable.name === SYSTEM_VARIABLE && !variable.commandId) return { shape: 'keyed', keys: SYSTEM_FIELDS };
  if (variable.source === 'restapi output') return { shape: 'keyed', keys: REST_FIELDS };
  if (variable.fields) return { shape: 'keyed', keys: variable.fields };
  switch (variable.type) {
    case 'list':
      return { shape: 'list', keys: [] };
    case 'datatable':
      return { shape: 'table', keys: identifiers(variable.columns ?? literalKeys('datatable', variable.initialValue)) };
    case 'dictionary':
    case 'record':
      return { shape: 'keyed', keys: identifiers(literalKeys(variable.type, variable.initialValue)) };
    case 'window':
      return { shape: 'keyed', keys: WINDOW_FIELDS };
    case 'credential':
      return { shape: 'keyed', keys: CREDENTIAL_FIELDS };
    case 'string':
      return { shape: 'text', keys: [] };
    default:
      return { shape: 'value', keys: [] };
  }
}

/**
 * Every variable a task declares, in first-seen order: `set`, `input`/`output`, loop variables (and `--index`),
 * `--output` targets, `catch --error` / `--errormessage` / `--errorline`, `runtask` output
 * mappings (`--xTo:var`) and the built-ins `$System$` and `$Global$`.
 */
export function collectVariables(commands: readonly Command[], options: CollectVariablesOptions = {}): DeclaredVariable[] {
  const found = new Map<string, DeclaredVariable>();
  const add = (name: string | undefined, source: string, type?: VariableType, commandId?: string, initialValue?: string) => {
    if (!name || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return;
    const existing = found.get(name);
    if (!existing) {
      found.set(name, { name, source, ...(type ? { type } : {}), ...(commandId ? { commandId } : {}), ...(initialValue !== undefined ? { initialValue } : {}) });
    }
    else if (!existing.type && type) existing.type = type;
  };

  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      const p = command.params;
      switch (command.type) {
        case 'set':
          add(p.name, 'set', asVariableType(p.type), command.id, p.value);
          break;
        case 'input':
        case 'output':
          add(p.name, command.type, asVariableType(p.type), command.id, command.type === 'input' ? p.default : undefined);
          break;
        case 'loop':
          add(p.variable, 'loop', p.type ? LOOP_VARIABLE_TYPES[p.type] : undefined, command.id);
          // --index: the round's position (0, 1, 2…).
          add(p.index, 'loop index', 'number', command.id);
          if (p.variable && p.type === 'datatable') {
            // The row has the columns of the table, when its declaration shows them.
            const table = found.get(/^\$([A-Za-z_][A-Za-z0-9_]*)\$$/.exec(p.table?.trim() ?? '')?.[1] ?? '');
            const columns = table?.type === 'datatable' ? (table.columns ?? literalKeys('datatable', table.initialValue)) : [];
            const row = found.get(p.variable);
            if (row && !row.fields && columns.length > 0) row.fields = columns;
          }
          if (p.variable && (p.type === 'eachfile' || p.type === 'eachfolder' || p.type === 'queue' || p.type === 'mail')) {
            const loopVariable = found.get(p.variable);
            if (loopVariable && !loopVariable.fields) {
              loopVariable.fields =
                p.type === 'eachfile' ? FILE_FIELDS : p.type === 'eachfolder' ? FOLDER_FIELDS : p.type === 'mail' ? MAIL_MESSAGE_FIELDS : WORK_ITEM_FIELDS;
            }
          }
          break;
        case 'runtask':
          for (const [key, value] of Object.entries(p)) {
            if (key.endsWith('To') && key.length > 2) add(value, 'runtask output', undefined, command.id);
          }
          break;
        case 'onerror': {
          // The agent fills `error` when --error is not set.
          const name = p.error?.trim() || 'error';
          add(name, 'task error handler', 'record', command.id);
          const error = found.get(name);
          if (error && !error.fields) error.fields = [...ERROR_FIELDS];
          break;
        }
      }
      // --onerror:continue --errorto:err (any simple command): the error record, when it failed.
      if (p.errorto) {
        add(p.errorto, 'error of a command', 'record', command.id);
        const error = found.get(p.errorto);
        if (error && !error.fields) error.fields = [...ERROR_FIELDS];
      }
      if (p.output) add(p.output, `${command.type} output`, outputType(command), command.id);
      const fields =
        command.type === 'pdf' && p.action === 'getinfo' ? PDF_INFO_FIELDS
        : command.type === 'mouse' && p.action === 'getposition' ? MOUSE_POSITION_FIELDS
        : command.type === 'queue' && p.action === 'next' ? WORK_ITEM_FIELDS
        : command.type === 'ocr' && p.action === 'find' ? OCR_POSITION_FIELDS
        : command.type === 'image' && p.action === 'find' ? IMAGE_MATCH_FIELDS
        : command.type === 'file' && p.action === 'getinfo' ? FILE_FIELDS
        : command.type === 'folder' && p.action === 'getinfo' ? FOLDER_FIELDS
        : command.type === 'sap' && p.action === 'getstatusbar' ? SAP_STATUS_FIELDS
        : command.type === 'ai' && p.action === 'classify' ? AI_CLASSIFY_FIELDS
        : command.type === 'ai' && p.action === 'extract' ? aiFieldNames(p.fields)
        : command.type === 'document' && p.action === 'classify' ? AI_CLASSIFY_FIELDS
        : command.type === 'document' && p.action === 'extract' ? aiFieldNames(p.fields)
        : undefined;
      if (p.output && fields && fields.length > 0) {
        const record = found.get(p.output);
        if (record && !record.fields) record.fields = fields;
      }
      // Data table operations: the columns of what they give, for column suggestions further on.
      if (command.type === 'datatable' || command.type === 'variable') trackTableColumns(command, found);
      // Extract data: the table has the columns the wizard made ($row.Title$ in a loop over it).
      if (p.output && command.type === 'capture' && p.action === 'extract') {
        const table = found.get(p.output);
        const columns = parseExtractColumns(p.columns).columns.map((column) => column.name).filter(Boolean);
        if (table && !table.columns && columns.length > 0) table.columns = columns;
      }
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) {
        if (clause.type === 'catch') {
          add(clause.params.error, 'catch', 'record', clause.id);
          const error = clause.params.error ? found.get(clause.params.error) : undefined;
          if (error && !error.fields) error.fields = [...ERROR_FIELDS];
          add(clause.params.errormessage, 'catch', 'string', clause.id);
          add(clause.params.errorline, 'catch', 'number', clause.id);
        }
        visit(clause.body);
      }
    }
  };

  visit(commands);
  add(SYSTEM_VARIABLE, 'system (built-in)', 'record');
  add(GLOBAL_VARIABLE, 'global values (built-in)', 'record');
  const globals = found.get(GLOBAL_VARIABLE);
  if (globals && !globals.commandId) globals.fields = [...(options.globals ?? [])];
  return [...found.values()];
}

/**
 * Renames a variable everywhere in a task: params that name a variable (`set --name`,
 * `--output`, loop `--variable`, catch targets, `runtask --xTo`) when they equal the old name,
 * and every `$old$` reference in other values — `$old.Property$` included, `$older$` not. Names
 * are matched case-insensitively, as the agent resolves them. Returns new command objects;
 * the input is not modified.
 */
export function renameVariable(commands: readonly Command[], oldName: string, newName: string): Command[] {
  const same = (value: string) => value.toLowerCase() === oldName.toLowerCase();

  const renameParams = (type: CommandName | ClauseName, params: CommandParams): CommandParams => {
    const spec = specFor(type);
    const discriminator = spec.discriminator?.param;
    const definitions = getSpecParams(spec, discriminator ? params[discriminator] : undefined);
    const kinds = new Map(definitions.map((param) => [param.name, param.kind]));
    // Source code (javascript --code) is not DSL text: its `$` belongs to the script.
    const code = new Set(definitions.filter((param) => param.language).map((param) => param.name));
    const next: CommandParams = {};
    for (const [key, value] of Object.entries(params)) {
      if (code.has(key)) {
        next[key] = value;
        continue;
      }
      // runtask maps callee outputs with --<output>To:<variable>.
      const namesVariable =
        kinds.get(key) === 'identifier' ||
        // The reserved --errorto (on-error option) names the variable that receives the error.
        key === 'errorto' ||
        (type === 'runtask' && !kinds.has(key) && key.endsWith('To') && key.length > 2);
      next[key] = namesVariable
        ? same(value)
          ? newName
          : value
        : replaceReferences(value, (match) => (same(match.name) ? referenceTo(newName, match.path) : match.text));
    }
    // onerror without --error fills `error`: renaming that variable names it explicitly.
    if (type === 'onerror' && params.error === undefined && same('error')) next.error = newName;
    return next;
  };

  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => ({
      ...command,
      params: renameParams(command.type, command.params),
      ...(command.body ? { body: visit(command.body) } : {}),
      ...(command.branches
        ? { branches: command.branches.map((clause) => ({ ...clause, params: renameParams(clause.type, clause.params), body: visit(clause.body) })) }
        : {}),
    }));

  return visit(commands);
}

/** Session names opened in a task by `open` (excel, xml), `create` (xml) or `connect` (database), in first-seen order. */
export function collectSessions(commands: readonly Command[], kind: SessionKind): string[] {
  const names = new Set<string>();
  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      const { action, session } = command.params;
      if (command.type === kind && (action === 'open' || action === 'create' || action === 'connect' || action === 'logon' || action === 'attach')) names.add(session ?? (kind === 'sap' ? 'SAP' : ''));
      names.delete('');
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) visit(clause.body);
    }
  };
  visit(commands);
  return [...names];
}