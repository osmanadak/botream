import type { Command } from '../types/commands.js';

/**
 * Data table operations of the `datatable` command (join, distinct, groupby, lookup, aggregate,
 * addcolumn --value) and Excel through an installed Microsoft Excel (`excel --action:open
 * --engine:excel`). The agent runs both (VariableExecutor / DataTableOperations.cs and
 * ExcelAppSession.cs); this module holds what the editor, the validator and dispatch need: the
 * `--aggregates` and `--on` formats and the checks that refuse such tasks to older agents.
 */

/** Agent capability (sent in its handshake) for the data table operations listed in {@link TABLE_OPERATIONS}. */
export const TABLE_OPERATIONS_CAPABILITY = 'table-operations';

/** Agent capability for `excel --engine:excel` (Microsoft Excel through COM) and the actions only it has. */
export const EXCEL_APP_CAPABILITY = 'excel-app';

/** Data table actions that agents before {@link TABLE_OPERATIONS_CAPABILITY} do not know. */
export const TABLE_OPERATIONS = ['distinct', 'groupby', 'lookup', 'aggregate'] as const;

/** Excel actions that need a workbook opened with `--engine:excel`. */
export const EXCEL_APP_ACTIONS = ['runmacro', 'refreshall', 'exportpdf', 'autofit'] as const;

/** The calculations of `datatable --action:groupby --aggregates`. */
export const TABLE_AGGREGATE_FUNCTIONS = ['sum', 'count', 'avg', 'min', 'max', 'first', 'last'] as const;
export type TableAggregateFunction = (typeof TABLE_AGGREGATE_FUNCTIONS)[number];

/** One calculation of a group: `Total=sum(Amount)`; count() has no column (it counts rows). */
export interface TableAggregate {
  name: string;
  function: TableAggregateFunction;
  column: string;
}

/** A column pair of `datatable --action:join --on`: `CustomerId` (same name) or `Id=CustomerId` (left=right). */
export interface TableJoinKey {
  left: string;
  right: string;
}

/** `Email, Name` → ['Email', 'Name'] (empty parts dropped). */
export function splitColumnList(text: string | undefined): string[] {
  return (text ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** The column name of a calculation written without one: count() → Count, sum(Amount) → Sum_Amount. */
export function defaultAggregateName(fn: TableAggregateFunction, column: string): string {
  const title = fn.charAt(0).toUpperCase() + fn.slice(1);
  return column.trim() ? `${title}_${column.trim().replace(/[^\p{L}\p{N}_]+/gu, '_')}` : title;
}

const AGGREGATE = /^(?:([^=(),]+?)\s*=\s*)?([A-Za-z]+)\s*\(\s*([^()]*?)\s*\)$/;

/**
 * Reads `--aggregates`: `Total=sum(Amount), Orders=count(), Last=max(Date)`. Names are optional
 * (`sum(Amount)` is named Sum_Amount). Fails on unknown functions, a missing column, or a name used twice.
 */
export function parseTableAggregates(text: string | undefined): { aggregates: TableAggregate[] } | { error: string } {
  const aggregates: TableAggregate[] = [];
  for (const part of (text ?? '').split(',').map((item) => item.trim()).filter(Boolean)) {
    const match = AGGREGATE.exec(part);
    if (!match) return { error: `'${part}' is not Name=function(Column), e.g. Total=sum(Amount) or Orders=count()` };
    const fn = match[2]!.toLowerCase() === 'average' ? 'avg' : match[2]!.toLowerCase();
    if (!(TABLE_AGGREGATE_FUNCTIONS as readonly string[]).includes(fn)) {
      return { error: `Unknown function '${match[2]}' in '${part}'. Use ${TABLE_AGGREGATE_FUNCTIONS.join(', ')}` };
    }
    const column = match[3]!.trim();
    if (!column && fn !== 'count') return { error: `${fn}() in '${part}' needs a column, e.g. ${fn}(Amount)` };
    const name = match[1]?.trim() || defaultAggregateName(fn as TableAggregateFunction, column);
    if (aggregates.some((other) => other.name.toLowerCase() === name.toLowerCase())) return { error: `Two calculations are named '${name}'` };
    aggregates.push({ name, function: fn as TableAggregateFunction, column });
  }
  return { aggregates };
}

/** Writes calculations as `--aggregates` text (the inverse of {@link parseTableAggregates}). */
export function formatTableAggregates(aggregates: readonly TableAggregate[]): string {
  return aggregates
    .filter((aggregate) => aggregate.name.trim() || aggregate.column.trim() || aggregate.function === 'count')
    .map((aggregate) => {
      const name = aggregate.name.trim() || defaultAggregateName(aggregate.function, aggregate.column);
      return `${name}=${aggregate.function}(${aggregate.column.trim()})`;
    })
    .join(', ');
}

/** Reads `--on`: `CustomerId`, `Id=CustomerId` or several pairs, comma separated. */
export function parseJoinKeys(text: string | undefined): { keys: TableJoinKey[] } | { error: string } {
  const parts = splitColumnList(text);
  if (parts.length === 0) return { error: 'Name the column both tables share, e.g. CustomerId, or Id=CustomerId' };
  const keys: TableJoinKey[] = [];
  for (const part of parts) {
    const sides = part.split('=').map((side) => side.trim());
    if (sides.length > 2 || sides.some((side) => side.length === 0)) return { error: `'${part}' is not Column or LeftColumn=RightColumn` };
    keys.push({ left: sides[0]!, right: sides[1] ?? sides[0]! });
  }
  return { keys };
}

/**
 * The columns of a join's result: the left table's, then the right table's except a key column
 * with the same name as its left key; a name already taken gets a suffix (Name_2).
 */
export function joinedColumns(left: readonly string[], right: readonly string[], keys: readonly TableJoinKey[]): string[] {
  const result = [...left];
  const taken = new Set(left.map((column) => column.toLowerCase()));
  for (const column of right) {
    if (keys.some((key) => key.right.toLowerCase() === column.toLowerCase() && key.left.toLowerCase() === column.toLowerCase())) continue;
    let name = column;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${column}_${n}`;
    taken.add(name.toLowerCase());
    result.push(name);
  }
  return result;
}

/** The node of a data table operation that older agents do not know, or null. */
function tableOperationOf(command: Command): string | null {
  if (command.type !== 'datatable' && command.type !== 'variable') return null;
  const { action } = command.params;
  if ((TABLE_OPERATIONS as readonly string[]).includes(action ?? '')) return action!;
  if (action === 'join' && command.params.with !== undefined) return 'join';
  if (action === 'addcolumn' && command.params.value !== undefined) return 'addcolumn --value';
  return null;
}

export function findInTree(commands: readonly Command[], describe: (command: Command) => string | null): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    const found = describe(command);
    if (found) return `${found}${command.line ? ` on line ${command.line}` : ''}`;
    const inner = findInTree([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)], describe);
    if (inner) return inner;
  }
  return null;
}

/**
 * The first data table operation in a tree that needs an agent with {@link TABLE_OPERATIONS_CAPABILITY}
 * (e.g. "the data table action groupby on line 4"), or null. Works on the tree as stored (`datatable`)
 * and as sent (`variable`). Disabled commands are ignored.
 */
export function tableOperationNeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) => {
    const operation = tableOperationOf(command);
    return operation ? `the data table action ${operation}` : null;
  });
}

/**
 * The first use of Microsoft Excel in a tree (`excel --engine:excel` or an action only it has) that
 * needs an agent with {@link EXCEL_APP_CAPABILITY}, or null. Disabled commands are ignored.
 */
export function excelAppNeedingNewAgent(commands: readonly Command[]): string | null {
  return findInTree(commands, (command) => {
    if (command.type !== 'excel') return null;
    const { action, engine } = command.params;
    if (action === 'open' && engine !== undefined && engine !== 'file') return 'excel --engine:excel (Microsoft Excel)';
    return (EXCEL_APP_ACTIONS as readonly string[]).includes(action ?? '') ? `excel --action:${action}` : null;
  });
}
