import type { ClauseName, Command, CommandClause, CommandName, CommandParams, ParamDefinition } from '../types/commands.js';
import { getSpecParams, isClauseName, isCommandName, specFor } from './command-definitions.js';
import { suggest } from './diagnostics.js';
import { replaceReferences } from './references.js';

/**
 * Formulas in values (Excel is the model): a param value whose text starts with `=` is calculated
 * when the command runs, e.g. `=$price$ * 1.2`, `=round($total$ * 0.18, 2)`,
 * `="Order " & $id$ & " is ready"`, `=if($amount$ > 1000, "Large", "Small")`.
 *
 * Grammar (keywords and function names are case-insensitive):
 * ```
 * formula  := '=' or
 * or       := and ('or' and)*
 * and      := not ('and' not)*
 * not      := 'not' not | compare
 * compare  := concat (('=' | '==' | '!=' | '<>' | '<' | '>' | '<=' | '>=') concat)?
 * concat   := additive ('&' additive)*
 * additive := multiply (('+' | '-') multiply)*
 * multiply := unary (('*' | '/' | '%') unary)*
 * unary    := ('-' | '+') unary | primary
 * primary  := number | "text" | $reference$ | true | false | null | name '(' args? ')' | '(' or ')'
 * args     := or ((',' | ';') or)*
 * ```
 * Numbers are written with a dot (`1.5`, invariant culture, no thousands separators); text goes in
 * double quotes with `""` for a quote inside (`"say ""hi"""`), and `$references$` inside text are
 * filled in. Results keep their type: number, text, true/false, date or empty.
 *
 * The agent (C#, Botream.Agent.Execution/Expressions/Formula*.cs) evaluates formulas; this module
 * parses and validates them for the editors and computes previews. Both follow the same rules and
 * error messages; tests/shared-tests/fixtures/formula-cases.json is checked by both test suites.
 *
 * A value that should start with a literal `=` is written with an apostrophe first: `'=== done ===`
 * (the apostrophe is removed when the task runs), as in Excel.
 */

// ─── Values ───────────────────────────────────────────────────────────

/**
 * A formula value: null (empty), text, number, true/false, a date, or what a variable holds
 * (list, record). Dates are wall-clock times stored in the Date's UTC fields, so date arithmetic
 * never crosses daylight-saving changes (like .NET DateTime).
 */
export type FormulaValue = null | string | number | boolean | Date | readonly unknown[] | Readonly<Record<string, unknown>>;

/** The agent capability (sent in its handshake) for formulas in values. */
export const FORMULAS_CAPABILITY = 'formulas';

export type FormulaCategory = 'text' | 'number' | 'date' | 'logic' | 'conversion';

export interface FormulaFunction {
  name: string;
  category: FormulaCategory;
  /** e.g. `round(number, digits?)` */
  signature: string;
  minArgs: number;
  /** Infinity for a list of any length. */
  maxArgs: number;
  description: string;
  example: string;
}

const fn = (name: string, category: FormulaCategory, signature: string, minArgs: number, maxArgs: number, description: string, example: string): FormulaFunction => ({
  name,
  category,
  signature,
  minArgs,
  maxArgs,
  description,
  example,
});

/** The functions formulas can use, in the order editors list them. */
export const FORMULA_FUNCTIONS: readonly FormulaFunction[] = [
  // Text
  fn('upper', 'text', 'upper(text)', 1, 1, 'The text in capital letters', '=upper($name$)'),
  fn('lower', 'text', 'lower(text)', 1, 1, 'The text in small letters', '=lower($email$)'),
  fn('proper', 'text', 'proper(text)', 1, 1, 'Every word starting with a capital letter', '=proper("ali veli")'),
  fn('trim', 'text', 'trim(text)', 1, 1, 'The text without spaces at the start and end', '=trim($name$)'),
  fn('len', 'text', 'len(text)', 1, 1, 'How many characters the text has (items, for a list)', '=len($code$)'),
  fn('left', 'text', 'left(text, count?)', 1, 2, 'The first characters of the text (1 when no count is given)', '=left($code$, 3)'),
  fn('right', 'text', 'right(text, count?)', 1, 2, 'The last characters of the text (1 when no count is given)', '=right($iban$, 4)'),
  fn('mid', 'text', 'mid(text, start, count)', 3, 3, 'Characters from the middle of the text; the first character is 1', '=mid($code$, 4, 2)'),
  fn('replace', 'text', 'replace(text, find, with)', 3, 3, 'The text with every "find" replaced (case-sensitive)', '=replace($amount$, ",", ".")'),
  fn('substitute', 'text', 'substitute(text, find, with)', 3, 3, 'Same as replace (the Excel name)', '=substitute($phone$, " ", "")'),
  fn('contains', 'text', 'contains(text, part)', 2, 2, 'true when the text contains the part (case-sensitive)', '=contains($subject$, "Invoice")'),
  fn('startswith', 'text', 'startswith(text, part)', 2, 2, 'true when the text starts with the part', '=startswith($code$, "TR")'),
  fn('endswith', 'text', 'endswith(text, part)', 2, 2, 'true when the text ends with the part', '=endswith($file$, ".pdf")'),
  fn('concat', 'text', 'concat(value, ...)', 1, Infinity, 'The values joined into one text (like &)', '=concat($first$, " ", $last$)'),
  fn('format', 'text', 'format(value, format, culture?)', 2, 3, 'A number or date as text in the given format, e.g. "0.00", "#,##0.00", "dd.MM.yyyy"', '=format($date$, "dd.MM.yyyy")'),
  fn('text', 'text', 'text(value, format, culture?)', 2, 3, 'Same as format (the Excel name)', '=text($total$, "#,##0.00")'),
  // Number
  fn('round', 'number', 'round(number, digits?)', 1, 2, 'Rounded to the digits after the point (0 when not given); 0.5 rounds away from zero', '=round($total$ * 0.18, 2)'),
  fn('roundup', 'number', 'roundup(number, digits?)', 1, 2, 'Rounded away from zero', '=roundup($hours$, 0)'),
  fn('rounddown', 'number', 'rounddown(number, digits?)', 1, 2, 'Rounded toward zero (the extra digits cut off)', '=rounddown($price$, 1)'),
  fn('abs', 'number', 'abs(number)', 1, 1, 'The number without its sign', '=abs($difference$)'),
  fn('min', 'number', 'min(number, ...)', 1, Infinity, 'The smallest of the numbers (lists included)', '=min($a$, $b$)'),
  fn('max', 'number', 'max(number, ...)', 1, Infinity, 'The largest of the numbers (lists included)', '=max($a$, 0)'),
  fn('int', 'number', 'int(number)', 1, 1, 'The number rounded down to a whole number', '=int($amount$)'),
  fn('mod', 'number', 'mod(number, divisor)', 2, 2, 'The remainder of a division (with the sign of the divisor)', '=mod($row$, 2)'),
  fn('power', 'number', 'power(number, power)', 2, 2, 'The number raised to a power', '=power(1.1, 3)'),
  fn('sqrt', 'number', 'sqrt(number)', 1, 1, 'The square root', '=sqrt($area$)'),
  fn('value', 'number', 'value(text, culture?)', 1, 2, 'Text as a number; with a culture such as "tr-TR" it reads 1.234,56', '=value("1.234,56", "tr-TR")'),
  // Date
  fn('today', 'date', 'today()', 0, 0, 'Today at 00:00', '=today()'),
  fn('now', 'date', 'now()', 0, 0, 'The current date and time', '=now()'),
  fn('date', 'date', 'date(year, month, day, hour?, minute?, second?)', 3, 6, 'A date from its parts', '=date(2026, 12, 31)'),
  fn('adddays', 'date', 'adddays(date, days)', 2, 2, 'The date plus (or minus) days', '=adddays(today(), -1)'),
  fn('addmonths', 'date', 'addmonths(date, months)', 2, 2, 'The date plus months (the day is kept, or the month\'s last day)', '=addmonths($start$, 1)'),
  fn('addyears', 'date', 'addyears(date, years)', 2, 2, 'The date plus years', '=addyears(today(), 1)'),
  fn('addhours', 'date', 'addhours(date, hours)', 2, 2, 'The date plus hours', '=addhours(now(), 2)'),
  fn('addminutes', 'date', 'addminutes(date, minutes)', 2, 2, 'The date plus minutes', '=addminutes(now(), 30)'),
  fn('year', 'date', 'year(date)', 1, 1, 'The year of the date', '=year($date$)'),
  fn('month', 'date', 'month(date)', 1, 1, 'The month of the date, 1 to 12', '=month(today())'),
  fn('day', 'date', 'day(date)', 1, 1, 'The day of the month, 1 to 31', '=day($date$)'),
  fn('hour', 'date', 'hour(date)', 1, 1, 'The hour, 0 to 23', '=hour(now())'),
  fn('minute', 'date', 'minute(date)', 1, 1, 'The minute, 0 to 59', '=minute(now())'),
  fn('weekday', 'date', 'weekday(date)', 1, 1, 'The day of the week: 1 Monday … 7 Sunday', '=weekday(today())'),
  fn('datediff', 'date', 'datediff(start, end, unit?)', 2, 3, 'Whole days (or hours, minutes, seconds, months, years) from start to end', '=datediff($invoiceDate$, today())'),
  // Logic
  fn('if', 'logic', 'if(condition, then, else?)', 2, 3, 'One value when the condition is true, another when it is not', '=if($amount$ > 1000, "Large", "Small")'),
  fn('and', 'logic', 'and(condition, ...)', 1, Infinity, 'true when every condition is true', '=and($a$ > 0, $b$ > 0)'),
  fn('or', 'logic', 'or(condition, ...)', 1, Infinity, 'true when any condition is true', '=or($status$ = "New", $status$ = "Open")'),
  fn('not', 'logic', 'not(condition)', 1, 1, 'true when the condition is false', '=not(isempty($email$))'),
  fn('isempty', 'logic', 'isempty(value)', 1, 1, 'true for empty text (spaces only included), an empty list or no value', '=isempty($note$)'),
  fn('iferror', 'logic', 'iferror(value, fallback)', 2, 2, 'The value, or the fallback when calculating it fails', '=iferror(value($text$), 0)'),
  // Conversion
  fn('tonumber', 'conversion', 'tonumber(value)', 1, 1, 'The value as a number', '=tonumber($quantity$) + 1'),
  fn('totext', 'conversion', 'totext(value)', 1, 1, 'The value as text', '=totext($count$)'),
];

const FUNCTIONS_BY_NAME = new Map(FORMULA_FUNCTIONS.map((definition) => [definition.name, definition]));

export function formulaFunction(name: string): FormulaFunction | undefined {
  return FUNCTIONS_BY_NAME.get(name.toLowerCase());
}

// ─── Where formulas are written ───────────────────────────────────────

/** True when the value is a formula (its text starts with `=`). */
export function isFormula(value: string | undefined): boolean {
  return value !== undefined && value.startsWith('=');
}

/** `'=…`: text that starts with a literal `=` (the first apostrophe is removed when the task runs). */
const ESCAPED_EQUALS = /^'+=/;

/** The value the agent gets for a non-formula value: `'=== done` → `=== done`. */
export function unescapeLiteralEquals(value: string): string {
  return ESCAPED_EQUALS.test(value) ? value.slice(1) : value;
}

/** Escapes a leading `=` (or `'=`) so the value stays literal text: `=== done` → `'=== done`. */
export function escapeLeadingEquals(value: string): string {
  return /^'*=/.test(value) ? `'${value}` : value;
}

/** Pickers whose values are structured (or resolved before the task runs), never calculated. */
const NO_FORMULA_PICKERS = new Set<ParamDefinition['picker']>([
  'task',
  'webProperties',
  'desktopProperties',
  'humanTaskForm',
  'duration',
  'outcomes',
  'assignee',
  'screenImage',
  'aggregates',
]);

/**
 * True when the param may hold a formula: values, text, numbers and true/false — not variable
 * names, choices, conditions, keys, source code, structured editors or params marked `literal`.
 */
export function acceptsFormula(definition: ParamDefinition): boolean {
  if (definition.kind !== 'value' && definition.kind !== 'string' && definition.kind !== 'number' && definition.kind !== 'boolean') return false;
  if (definition.language || definition.literal || definition.hidden || definition.managedBy) return false;
  return !(definition.picker && NO_FORMULA_PICKERS.has(definition.picker));
}

/**
 * The params of a command or clause that may hold formulas, for its current action/type.
 * runtask's input values (`--amount:…`, not the `--xTo` output mappings) may too.
 */
export function formulaParamNames(type: CommandName | ClauseName, params: CommandParams): Set<string> {
  if (!isCommandName(type) && !isClauseName(type)) return new Set();
  const spec = specFor(type);
  const discriminator = spec.discriminator?.param;
  const definitions = getSpecParams(spec, discriminator ? params[discriminator] : undefined);
  const names = new Set(definitions.filter(acceptsFormula).map((definition) => definition.name));
  if (type === 'runtask') {
    const known = new Set(definitions.map((definition) => definition.name));
    for (const key of Object.keys(params)) if (!known.has(key) && !(key.endsWith('To') && key.length > 2)) names.add(key);
  }
  return names;
}

function mapParams(commands: readonly Command[], map: (node: Command | CommandClause, formulas: Set<string>) => Command['params'] | null, extra?: (node: Command | CommandClause, formulas: Set<string>) => Partial<Command>): Command[] {
  const visitNode = <T extends Command | CommandClause>(node: T): T => {
    const formulas = formulaParamNames(node.type, node.params);
    const params = map(node, formulas);
    return { ...node, ...(params ? { params } : {}), ...(extra ? extra(node, formulas) : {}) };
  };
  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => ({
      ...visitNode(command),
      ...(command.body ? { body: visit(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...visitNode(clause), body: visit(clause.body) })) } : {}),
    }));
  return visit(commands);
}

/**
 * Tasks saved before formulas (task syntax 5): a value that starts with `=` in a param that may
 * now hold a formula is escaped (`'=== done ===`), so it means what it meant before.
 */
export function escapeLeadingEqualsInCommands(commands: readonly Command[]): Command[] {
  return mapParams(commands, (node, formulas) => {
    if (!Object.entries(node.params).some(([name, value]) => formulas.has(name) && /^'*=/.test(value))) return null;
    return Object.fromEntries(Object.entries(node.params).map(([name, value]) => [name, formulas.has(name) ? escapeLeadingEquals(value) : value]));
  });
}

/**
 * The tree as agents get it: every node lists the params that hold formulas (`formulas`), and
 * escaped literal values lose their apostrophe (`'=== done` → `=== done`). Apply last, to the tree
 * that is sent (after the switch and typed data command conversions).
 */
export function withFormulas(commands: readonly Command[]): Command[] {
  return mapParams(
    commands,
    (node, formulas) => {
      if (!Object.entries(node.params).some(([name, value]) => formulas.has(name) && ESCAPED_EQUALS.test(value))) return null;
      return Object.fromEntries(Object.entries(node.params).map(([name, value]) => [name, formulas.has(name) ? unescapeLiteralEquals(value) : value]));
    },
    (node, formulas) => {
      const names = Object.entries(node.params).filter(([name, value]) => formulas.has(name) && isFormula(value)).map(([name]) => name);
      return names.length > 0 ? { formulas: names } : {};
    },
  );
}

/**
 * The first formula in a tree, in words ("a formula in --value on line 3"), or null. Agents
 * without {@link FORMULAS_CAPABILITY} would take formulas as text, so such tasks are refused.
 * Disabled commands are ignored.
 */
export function formulaNeedingNewAgent(commands: readonly Command[]): string | null {
  const inNode = (node: Command | CommandClause): string | null => {
    const formulas = formulaParamNames(node.type, node.params);
    const name = Object.entries(node.params).find(([key, value]) => formulas.has(key) && isFormula(value))?.[0];
    return name ? `a formula in --${name}${node.line ? ` on line ${node.line}` : ''}` : null;
  };
  for (const command of commands) {
    if (command.disabled) continue;
    const found =
      inNode(command) ??
      formulaNeedingNewAgent(command.body ?? []) ??
      (command.branches ?? []).map((clause) => inNode(clause) ?? formulaNeedingNewAgent(clause.body)).find((text) => text !== null) ??
      null;
    if (found) return found;
  }
  return null;
}

// ─── Tokens ───────────────────────────────────────────────────────────

export type FormulaTokenKind = 'number' | 'text' | 'reference' | 'name' | 'operator' | 'paren' | 'separator' | 'error';

export interface FormulaToken {
  kind: FormulaTokenKind;
  /** The token as written. */
  text: string;
  /** Offsets in the whole value (0 is the leading `=`); `end` is exclusive. */
  start: number;
  end: number;
}

export interface FormulaProblem {
  message: string;
  start: number;
  end: number;
  severity: 'error' | 'warning';
  code: 'formula-syntax' | 'formula-unknown-function' | 'formula-arguments' | 'formula-unknown-variable';
}

class FormulaSyntaxError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
    readonly code: FormulaProblem['code'] = 'formula-syntax',
  ) {
    super(message);
  }
}

const REFERENCE = /\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*\$/y;
const OPEN_REFERENCE = /\$[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*/y;
const NUMBER = /\d+(?:\.\d+)?/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const OPERATORS = ['<=', '>=', '<>', '!=', '==', '=', '<', '>', '+', '-', '*', '/', '%', '&'];

function sticky(pattern: RegExp, text: string, index: number): string | null {
  pattern.lastIndex = index;
  return pattern.exec(text)?.[0] ?? null;
}

/**
 * The tokens of a formula (the leading `=` excluded). With `lenient`, problems become `error`
 * tokens (for highlighting); otherwise the first one throws.
 */
function tokenizeFormula(formula: string, lenient: boolean): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let index = 1;
  const fail = (message: string, start: number, end: number): void => {
    if (!lenient) throw new FormulaSyntaxError(message, start, end);
    tokens.push({ kind: 'error', text: formula.slice(start, end), start, end });
  };
  while (index < formula.length) {
    const char = formula[index]!;
    if (/\s/.test(char)) {
      index++;
      continue;
    }
    const start = index;
    if (char === '"') {
      let end = index + 1;
      for (;;) {
        const quote = formula.indexOf('"', end);
        if (quote < 0) {
          end = -1;
          break;
        }
        if (formula[quote + 1] === '"') {
          end = quote + 2;
          continue;
        }
        end = quote + 1;
        break;
      }
      if (end < 0) {
        fail('the text is missing its closing quote (")', start, formula.length);
        index = formula.length;
        continue;
      }
      tokens.push({ kind: 'text', text: formula.slice(start, end), start, end });
      index = end;
      continue;
    }
    if (char === '$') {
      const reference = sticky(REFERENCE, formula, index);
      if (reference) {
        tokens.push({ kind: 'reference', text: reference, start, end: start + reference.length });
        index += reference.length;
        continue;
      }
      const open = sticky(OPEN_REFERENCE, formula, index);
      const end = start + (open?.length ?? 1);
      fail(open ? `variables are written between dollar signs: ${open}$` : "unexpected '$' (variables are written as $name$)", start, end);
      index = end;
      continue;
    }
    const number = sticky(NUMBER, formula, index);
    if (number) {
      tokens.push({ kind: 'number', text: number, start, end: start + number.length });
      index += number.length;
      continue;
    }
    const name = sticky(NAME, formula, index);
    if (name) {
      tokens.push({ kind: 'name', text: name, start, end: start + name.length });
      index += name.length;
      continue;
    }
    if (char === '(' || char === ')') {
      tokens.push({ kind: 'paren', text: char, start, end: start + 1 });
      index++;
      continue;
    }
    if (char === ',' || char === ';') {
      tokens.push({ kind: 'separator', text: char, start, end: start + 1 });
      index++;
      continue;
    }
    const operator = OPERATORS.find((candidate) => formula.startsWith(candidate, index));
    if (operator) {
      tokens.push({ kind: 'operator', text: operator, start, end: start + operator.length });
      index += operator.length;
      continue;
    }
    fail(char === "'" ? "text goes in double quotes: \"…\"" : `unexpected '${char}'`, start, start + 1);
    index++;
  }
  return tokens;
}

/** Tokens for highlighting: never fails (problems are `error` tokens). */
export function formulaTokens(formula: string): FormulaToken[] {
  return isFormula(formula) ? tokenizeFormula(formula, true) : [];
}

// ─── Syntax tree ──────────────────────────────────────────────────────

export type FormulaNode =
  | { kind: 'number'; value: number; start: number; end: number }
  | { kind: 'text'; value: string; start: number; end: number }
  | { kind: 'boolean'; value: boolean; start: number; end: number }
  | { kind: 'null'; start: number; end: number }
  | { kind: 'reference'; text: string; name: string; start: number; end: number }
  | { kind: 'unary'; operator: '-' | '+' | 'not'; operand: FormulaNode; start: number; end: number }
  | { kind: 'binary'; operator: string; left: FormulaNode; right: FormulaNode; start: number; end: number }
  | { kind: 'call'; name: string; args: FormulaNode[]; start: number; end: number };

const COMPARISONS = new Set(['=', '==', '!=', '<>', '<', '>', '<=', '>=']);

/** Argument counts in words: "1 value", "1 or 2 values", "at least 1 value", "no values". */
function argumentCount(definition: FormulaFunction): string {
  const { minArgs: min, maxArgs: max } = definition;
  const values = (count: number) => `${count} value${count === 1 ? '' : 's'}`;
  if (max === 0) return 'no values';
  if (max === Infinity) return `at least ${values(min)}`;
  if (min === max) return values(min);
  return max === min + 1 ? `${min} or ${values(max)}` : `${min} to ${values(max)}`;
}

class FormulaParser {
  private position = 0;

  constructor(
    private readonly tokens: FormulaToken[],
    private readonly formula: string,
  ) {}

  private peek(): FormulaToken | undefined {
    return this.tokens[this.position];
  }

  private isOperator(...operators: string[]): boolean {
    const token = this.peek();
    return token?.kind === 'operator' && operators.includes(token.text);
  }

  private isKeyword(keyword: string): boolean {
    const token = this.peek();
    // `and(`/`or(`/`not(` are function calls, not operators.
    return token?.kind === 'name' && token.text.toLowerCase() === keyword && this.tokens[this.position + 1]?.text !== '(';
  }

  parse(): FormulaNode {
    if (this.tokens.length === 0) throw new FormulaSyntaxError("a formula needs something after '='", 0, this.formula.length);
    const node = this.parseOr();
    const extra = this.peek();
    if (extra) throw new FormulaSyntaxError(extra.text === ')' ? "unexpected ')' (no '(' to close)" : `unexpected '${extra.text}'`, extra.start, extra.end);
    return node;
  }

  private parseOr(): FormulaNode {
    let left = this.parseAnd();
    while (this.peek()?.kind === 'name' && this.peek()!.text.toLowerCase() === 'or') {
      const token = this.tokens[this.position++]!;
      const right = this.parseAnd();
      left = { kind: 'binary', operator: 'or', left, right, start: token.start, end: token.end };
    }
    return left;
  }

  private parseAnd(): FormulaNode {
    let left = this.parseNot();
    while (this.peek()?.kind === 'name' && this.peek()!.text.toLowerCase() === 'and') {
      const token = this.tokens[this.position++]!;
      const right = this.parseNot();
      left = { kind: 'binary', operator: 'and', left, right, start: token.start, end: token.end };
    }
    return left;
  }

  private parseNot(): FormulaNode {
    if (this.isKeyword('not')) {
      const token = this.tokens[this.position++]!;
      return { kind: 'unary', operator: 'not', operand: this.parseNot(), start: token.start, end: token.end };
    }
    return this.parseCompare();
  }

  private parseCompare(): FormulaNode {
    const left = this.parseConcat();
    const token = this.peek();
    if (token?.kind !== 'operator' || !COMPARISONS.has(token.text)) return left;
    this.position++;
    const right = this.parseConcat();
    return { kind: 'binary', operator: token.text, left, right, start: token.start, end: token.end };
  }

  private parseConcat(): FormulaNode {
    let left = this.parseAdditive();
    while (this.isOperator('&')) {
      const token = this.tokens[this.position++]!;
      left = { kind: 'binary', operator: '&', left, right: this.parseAdditive(), start: token.start, end: token.end };
    }
    return left;
  }

  private parseAdditive(): FormulaNode {
    let left = this.parseMultiply();
    while (this.isOperator('+', '-')) {
      const token = this.tokens[this.position++]!;
      left = { kind: 'binary', operator: token.text, left, right: this.parseMultiply(), start: token.start, end: token.end };
    }
    return left;
  }

  private parseMultiply(): FormulaNode {
    let left = this.parseUnary();
    while (this.isOperator('*', '/', '%')) {
      const token = this.tokens[this.position++]!;
      left = { kind: 'binary', operator: token.text, left, right: this.parseUnary(), start: token.start, end: token.end };
    }
    return left;
  }

  private parseUnary(): FormulaNode {
    if (this.isOperator('-', '+')) {
      const token = this.tokens[this.position++]!;
      return { kind: 'unary', operator: token.text as '-' | '+', operand: this.parseUnary(), start: token.start, end: token.end };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaNode {
    const token = this.peek();
    if (!token) throw new FormulaSyntaxError('the formula ends too early: a value is missing', this.formula.length, this.formula.length + 1);
    this.position++;
    const { start, end } = token;
    switch (token.kind) {
      case 'number':
        return { kind: 'number', value: Number(token.text), start, end };
      case 'text':
        return { kind: 'text', value: token.text.slice(1, -1).replace(/""/g, '"'), start, end };
      case 'reference':
        return { kind: 'reference', text: token.text, name: /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(token.text)![1]!, start, end };
      case 'paren': {
        if (token.text === ')') throw new FormulaSyntaxError("unexpected ')': a value is missing", start, end);
        const inner = this.parseOr();
        this.expectClose(token);
        return inner;
      }
      case 'name':
        return this.parseName(token);
      default:
        throw new FormulaSyntaxError(`unexpected '${token.text}': a value is missing`, start, end);
    }
  }

  private expectClose(open: FormulaToken): void {
    const token = this.peek();
    if (token?.kind === 'paren' && token.text === ')') {
      this.position++;
      return;
    }
    throw token
      ? new FormulaSyntaxError(`expected ')' or ',' but found '${token.text}'`, token.start, token.end)
      : new FormulaSyntaxError("missing ')'", open.start, open.end);
  }

  private parseName(token: FormulaToken): FormulaNode {
    const lower = token.text.toLowerCase();
    const { start, end } = token;
    if (this.peek()?.kind === 'paren' && this.peek()!.text === '(') {
      const open = this.tokens[this.position++]!;
      const definition = formulaFunction(lower);
      if (!definition) {
        const hint = suggest(lower, FORMULA_FUNCTIONS.map((candidate) => candidate.name));
        throw new FormulaSyntaxError(`unknown function '${token.text}'${hint ? ` (did you mean ${hint}?)` : ''}`, start, end, 'formula-unknown-function');
      }
      const args: FormulaNode[] = [];
      if (!(this.peek()?.kind === 'paren' && this.peek()!.text === ')')) {
        for (;;) {
          args.push(this.parseOr());
          if (this.peek()?.kind !== 'separator') break;
          this.position++;
        }
      }
      const close = this.peek();
      this.expectClose(open);
      if (args.length < definition.minArgs || args.length > definition.maxArgs) {
        throw new FormulaSyntaxError(`${definition.name}() takes ${argumentCount(definition)}, got ${args.length}`, start, close?.end ?? end, 'formula-arguments');
      }
      return { kind: 'call', name: definition.name, args, start, end };
    }
    if (lower === 'true' || lower === 'false') return { kind: 'boolean', value: lower === 'true', start, end };
    if (lower === 'null') return { kind: 'null', start, end };
    if (formulaFunction(lower)) throw new FormulaSyntaxError(`${lower} is a function: write ${lower}(…)`, start, end);
    throw new FormulaSyntaxError(`unknown name '${token.text}': text goes in quotes ("${token.text}") and variables between dollar signs ($${token.text}$)`, start, end);
  }
}

export type FormulaParseResult = { ok: true; node: FormulaNode } | { ok: false; problem: FormulaProblem };

/** Parses a formula (with its leading `=`). Unknown functions and wrong argument counts are syntax errors too. */
export function parseFormula(formula: string): FormulaParseResult {
  try {
    if (!isFormula(formula)) throw new FormulaSyntaxError("a formula starts with '='", 0, 1);
    return { ok: true, node: new FormulaParser(tokenizeFormula(formula, false), formula).parse() };
  } catch (error) {
    if (error instanceof FormulaSyntaxError) return { ok: false, problem: { message: error.message, start: error.start, end: error.end, severity: 'error', code: error.code } };
    throw error;
  }
}

function walkNodes(node: FormulaNode, visit: (node: FormulaNode) => void): void {
  visit(node);
  if (node.kind === 'unary') walkNodes(node.operand, visit);
  else if (node.kind === 'binary') {
    walkNodes(node.left, visit);
    walkNodes(node.right, visit);
  } else if (node.kind === 'call') node.args.forEach((arg) => walkNodes(arg, visit));
}

export interface ValidateFormulaOptions {
  /** Lower-cased names of the task's variables; references to others are reported (warning). */
  variableNames?: ReadonlySet<string>;
}

/** What is wrong with a formula: the syntax error, or references to variables the task does not have. */
export function validateFormula(formula: string, options: ValidateFormulaOptions = {}): FormulaProblem[] {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return [parsed.problem];
  const problems: FormulaProblem[] = [];
  const known = options.variableNames;
  if (known) {
    walkNodes(parsed.node, (node) => {
      if (node.kind === 'reference' && !known.has(node.name.toLowerCase())) {
        problems.push({ message: `the task has no variable named ${node.name}`, start: node.start, end: node.end, severity: 'warning', code: 'formula-unknown-variable' });
      }
    });
  }
  return problems;
}

// ─── Evaluation (editor previews; the agent evaluates when the task runs) ───

/** A calculation error, with the position in the formula (0 is the `=`). */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
  ) {
    super(message);
  }
}

export interface EvaluateFormulaOptions {
  /** The value of a variable (by name, case-insensitive); undefined when it does not exist. */
  variable: (name: string) => { value: unknown } | undefined;
  /** The current time as a wall-clock date (see {@link FormulaValue}); defaults to now. */
  now?: Date;
}

export type FormulaResult = { ok: true; value: FormulaValue } | { ok: false; error: string; start: number; end: number };

const pad = (value: number, length = 2): string => String(Math.abs(value)).padStart(length, '0');

/** A wall-clock date from its parts (see {@link FormulaValue}). */
export function wallClockDate(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, millisecond = 0): Date {
  const date = new Date(Date.UTC(2000, 0, 1, hour, minute, second, millisecond));
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

/** Now as a wall-clock date. */
export function wallClockNow(): Date {
  const now = new Date();
  return wallClockDate(now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
}

const isDate = (value: unknown): value is Date => value instanceof Date;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !isDate(value);

/** `yyyy-MM-dd HH:mm:ss`, as the agent writes dates as text. */
function dateText(date: Date): string {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** Numbers as the agent's decimals print them: no float noise (0.1 + 0.2 = 0.3). */
function clean(value: number): number {
  if (!Number.isFinite(value)) throw new Error('number is too large');
  return value === 0 ? 0 : Number(value.toPrecision(15));
}

function numberText(value: number): string {
  if (Number.isInteger(value) || Math.abs(value) >= 1e-6) {
    const text = String(value);
    if (!/e/i.test(text)) return text;
  }
  // Avoid exponent notation, as decimals never use it.
  return value.toFixed(20).replace(/0+$/, '').replace(/\.$/, '');
}

/** The text form of a value (as the agent's ValueConverter.ToText). */
export function formulaValueToText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return numberText(value);
  if (isDate(value)) return dateText(value);
  return JSON.stringify(value, (_key, inner: unknown) => (isDate(inner) ? dateText(inner) : inner));
}

/** What kind of value a result is, for previews. */
export function formulaValueKind(value: FormulaValue): 'empty' | 'text' | 'number' | 'boolean' | 'date' | 'list' | 'record' {
  if (value === null) return 'empty';
  if (typeof value === 'string') return 'text';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (isDate(value)) return 'date';
  return Array.isArray(value) ? 'list' : 'record';
}

const NUMBER_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

function tryNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean' || value === null || value === undefined || isDate(value)) return undefined;
  const text = formulaValueToText(value).trim();
  return NUMBER_TEXT.test(text) ? Number(text) : undefined;
}

/** `1,234.5` → separators of a culture ("tr-TR": `.` and `,`); undefined = invariant. */
function separators(culture: string | undefined): { group: string; decimal: string } {
  if (!culture) return { group: ',', decimal: '.' };
  try {
    const parts = new Intl.NumberFormat(culture).formatToParts(1234567.5);
    return { group: parts.find((part) => part.type === 'group')?.value ?? ',', decimal: parts.find((part) => part.type === 'decimal')?.value ?? '.' };
  } catch {
    throw new Error(`unknown culture '${culture}'`);
  }
}

const INVARIANT_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const INVARIANT_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function nameIn(culture: string | undefined, date: Date, part: 'month' | 'weekday', long: boolean): string {
  if (!culture) {
    const name = part === 'month' ? INVARIANT_MONTHS[date.getUTCMonth()]! : INVARIANT_DAYS[date.getUTCDay()]!;
    return long ? name : name.slice(0, 3);
  }
  return new Intl.DateTimeFormat(culture, { [part]: long ? 'long' : 'short', timeZone: 'UTC' }).format(date);
}

/** A date in a .NET custom date format (dd, MM, yyyy, HH, mm, ss, MMM, dddd, tt, 'literal' …). */
function formatDate(date: Date, format: string, culture: string | undefined): string {
  let result = '';
  let index = 0;
  while (index < format.length) {
    const char = format[index]!;
    if (char === "'" || char === '"') {
      const end = format.indexOf(char, index + 1);
      result += format.slice(index + 1, end < 0 ? format.length : end);
      index = end < 0 ? format.length : end + 1;
      continue;
    }
    if (char === '\\') {
      result += format[index + 1] ?? '';
      index += 2;
      continue;
    }
    let count = 1;
    while (format[index + count] === char) count++;
    index += count;
    const hours = date.getUTCHours();
    switch (char) {
      case 'y':
        result += count === 2 ? pad(date.getUTCFullYear() % 100) : count === 1 ? String(date.getUTCFullYear() % 100) : pad(date.getUTCFullYear(), count);
        break;
      case 'M':
        result += count >= 4 ? nameIn(culture, date, 'month', true) : count === 3 ? nameIn(culture, date, 'month', false) : count === 2 ? pad(date.getUTCMonth() + 1) : String(date.getUTCMonth() + 1);
        break;
      case 'd':
        result += count >= 4 ? nameIn(culture, date, 'weekday', true) : count === 3 ? nameIn(culture, date, 'weekday', false) : count === 2 ? pad(date.getUTCDate()) : String(date.getUTCDate());
        break;
      case 'H':
        result += count >= 2 ? pad(hours) : String(hours);
        break;
      case 'h':
        result += count >= 2 ? pad(hours % 12 || 12) : String(hours % 12 || 12);
        break;
      case 'm':
        result += count >= 2 ? pad(date.getUTCMinutes()) : String(date.getUTCMinutes());
        break;
      case 's':
        result += count >= 2 ? pad(date.getUTCSeconds()) : String(date.getUTCSeconds());
        break;
      case 'f':
        result += pad(date.getUTCMilliseconds(), 3).slice(0, count).padEnd(count, '0');
        break;
      case 't':
        result += (hours < 12 ? 'AM' : 'PM').slice(0, count >= 2 ? 2 : 1);
        break;
      default:
        result += char.repeat(count);
    }
  }
  return result;
}

/** Rounds half away from zero (as decimal rounding does). */
function roundAway(value: number, digits: number): number {
  const factor = 10 ** digits;
  const scaled = Math.abs(value) * factor;
  const rounded = Math.round(Number(scaled.toPrecision(15))) / factor;
  return clean(Math.sign(value) * rounded);
}

function groupDigits(integer: string, group: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, group);
}

/** A number in a .NET numeric format: standard N2/F2/D5, or custom with 0 # . , % and literal text. */
function formatNumber(value: number, format: string, culture: string | undefined): string {
  const { group, decimal } = separators(culture);
  const standard = /^([NnFfDd])(\d*)$/.exec(format);
  if (standard) {
    const letter = standard[1]!.toUpperCase();
    if (letter === 'D') {
      if (!Number.isInteger(value)) throw new Error(`format(): "${format}" needs a whole number`);
      return (value < 0 ? '-' : '') + String(Math.abs(value)).padStart(Number(standard[2] || 0), '0');
    }
    const digits = standard[2] ? Number(standard[2]) : 2;
    const rounded = roundAway(value, digits);
    const [integer, fraction = ''] = Math.abs(rounded).toFixed(digits).split('.');
    return (rounded < 0 ? '-' : '') + (letter === 'N' ? groupDigits(integer!, group) : integer!) + (digits > 0 ? decimal + fraction : '');
  }
  const section = format.split(';')[0]!;
  const first = section.search(/[0#]/);
  if (first < 0) return section;
  let last = first;
  for (let index = first; index < section.length; index++) if (/[0#.,]/.test(section[index]!)) last = index;
  const prefix = section.slice(0, first);
  const suffix = section.slice(last + 1);
  const pattern = section.slice(first, last + 1);
  const scaled = /%/.test(prefix + suffix) ? value * 100 : value;
  const [integerPattern, fractionPattern = ''] = pattern.split('.');
  const maxDecimals = (fractionPattern.match(/[0#]/g) ?? []).length;
  const minDecimals = (fractionPattern.match(/0/g) ?? []).length;
  const minInteger = (integerPattern!.match(/0/g) ?? []).length;
  const rounded = roundAway(scaled, maxDecimals);
  let [integer, fraction = ''] = Math.abs(rounded).toFixed(maxDecimals).split('.');
  while (fraction.length > minDecimals && fraction.endsWith('0')) fraction = fraction.slice(0, -1);
  integer = integer === '0' && minInteger === 0 ? '' : integer!.padStart(minInteger, '0');
  if (/[0#],[0#]/.test(integerPattern!)) integer = groupDigits(integer, group);
  const sign = rounded < 0 && (integer !== '' || fraction !== '') && /[1-9]/.test(integer + fraction) ? '-' : '';
  return prefix + sign + integer + (fraction ? decimal + fraction : '') + suffix;
}

class Evaluator {
  private readonly now: Date;

  constructor(
    private readonly formula: string,
    private readonly options: EvaluateFormulaOptions,
  ) {
    this.now = options.now ?? wallClockNow();
  }

  private fail(node: FormulaNode, message: string): never {
    throw new FormulaError(message, node.start, node.end);
  }

  private resolve(node: Extract<FormulaNode, { kind: 'reference' }>): FormulaValue {
    return this.resolveText(node.text, node);
  }

  private resolveText(reference: string, node: FormulaNode): FormulaValue {
    const match = /^\$([A-Za-z_][A-Za-z0-9_]*)(.*)\$$/.exec(reference)!;
    const found = this.options.variable(match[1]!);
    if (!found) this.fail(node, `Variable '$${match[1]}$' is not defined`);
    let value: unknown = found.value;
    for (const part of match[2]!.matchAll(/\.([A-Za-z_][A-Za-z0-9_]*)|\[(\d+)\]/g)) {
      if (part[1] !== undefined) {
        const name = part[1];
        if (isRecord(value)) {
          const key = name in value ? name : Object.keys(value).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
          if (key !== undefined) {
            value = value[key];
            continue;
          }
        }
        if ((Array.isArray(value) || isRecord(value)) && name.toLowerCase() === 'count') value = Array.isArray(value) ? value.length : Object.keys(value).length;
        else if (typeof value === 'string' && name.toLowerCase() === 'length') value = value.length;
        else this.fail(node, `'${reference}': property '${name}' does not exist`);
      } else {
        const index = Number(part[2]);
        if (!Array.isArray(value)) this.fail(node, `'${reference}' is not a list`);
        if (index >= value.length) this.fail(node, `'${reference}': index ${index} is out of range (count ${value.length})`);
        value = value[index];
      }
    }
    return (value ?? null) as FormulaValue;
  }

  private interpolate(text: string, node: FormulaNode): string {
    return replaceReferences(text, (match) => formulaValueToText(this.resolveText(match.text, node)));
  }

  evaluate(node: FormulaNode): FormulaValue {
    switch (node.kind) {
      case 'number':
        return node.value;
      case 'text':
        return this.interpolate(node.value, node);
      case 'boolean':
        return node.value;
      case 'null':
        return null;
      case 'reference':
        return this.resolve(node);
      case 'unary': {
        const value = this.evaluate(node.operand);
        if (node.operator === 'not') return !isTruthy(value);
        const number = this.arithmetic(node, value);
        return node.operator === '-' ? clean(-number) : number;
      }
      case 'binary':
        return this.binary(node);
      case 'call':
        return this.call(node);
    }
  }

  /** A number for + - * / %: empty counts as 0. */
  private arithmetic(node: FormulaNode, value: FormulaValue): number {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return 0;
    const number = tryNumber(value);
    if (number === undefined) {
      const operator = node.kind === 'binary' || node.kind === 'unary' ? node.operator : '?';
      this.fail(node, `'${operator}' needs numbers, got '${formulaValueToText(value)}'${operator === '+' ? ' (join text with &)' : ''}`);
    }
    return number;
  }

  private binary(node: Extract<FormulaNode, { kind: 'binary' }>): FormulaValue {
    const { operator } = node;
    if (operator === 'and') return isTruthy(this.evaluate(node.left)) && isTruthy(this.evaluate(node.right));
    if (operator === 'or') return isTruthy(this.evaluate(node.left)) || isTruthy(this.evaluate(node.right));
    const left = this.evaluate(node.left);
    const right = this.evaluate(node.right);
    if (operator === '&') return formulaValueToText(left) + formulaValueToText(right);
    if (COMPARISONS.has(operator)) return compareFormulaValues(left, operator, right);
    const a = this.arithmetic(node, left);
    const b = this.arithmetic(node, right);
    const guard = (compute: () => number): number => {
      try {
        return clean(compute());
      } catch {
        this.fail(node, 'number is too large');
      }
    };
    switch (operator) {
      case '+':
        return guard(() => a + b);
      case '-':
        return guard(() => a - b);
      case '*':
        return guard(() => a * b);
      case '/':
        if (b === 0) this.fail(node, 'division by zero');
        return guard(() => a / b);
      default:
        if (b === 0) this.fail(node, 'division by zero');
        return guard(() => modulo(a, b));
    }
  }

  private number(node: Extract<FormulaNode, { kind: 'call' }>, value: FormulaValue): number {
    if (value === null || (typeof value === 'string' && value.trim() === '')) return 0;
    const number = tryNumber(value);
    if (number === undefined) this.fail(node, `${node.name}() needs a number, got '${formulaValueToText(value)}'`);
    return number;
  }

  private whole(node: Extract<FormulaNode, { kind: 'call' }>, value: FormulaValue): number {
    const number = this.number(node, value);
    if (!Number.isInteger(number)) this.fail(node, `${node.name}() needs a whole number, got ${numberText(number)}`);
    return number;
  }

  private date(node: Extract<FormulaNode, { kind: 'call' }>, value: FormulaValue): Date {
    if (isDate(value)) return value;
    const parsed = typeof value === 'string' ? parseDateText(value, this.now) : undefined;
    if (!parsed) this.fail(node, `${node.name}() needs a date, got '${formulaValueToText(value)}'`);
    return parsed;
  }

  private text(value: FormulaValue): string {
    return formulaValueToText(value);
  }

  private culture(node: Extract<FormulaNode, { kind: 'call' }>, value: FormulaValue | undefined): string | undefined {
    if (value === undefined) return undefined;
    const culture = this.text(value).trim();
    if (culture === '') return undefined;
    let known = false;
    try {
      known = Intl.NumberFormat.supportedLocalesOf([culture]).length > 0;
    } catch {
      known = false;
    }
    if (!known) this.fail(node, `unknown culture '${culture}'`);
    return culture;
  }

  private call(node: Extract<FormulaNode, { kind: 'call' }>): FormulaValue {
    const { name, args: nodes } = node;
    // Lazy: only the branch that is chosen is calculated.
    if (name === 'if') {
      return isTruthy(this.evaluate(nodes[0]!)) ? this.evaluate(nodes[1]!) : nodes[2] ? this.evaluate(nodes[2]) : null;
    }
    if (name === 'iferror') {
      try {
        return this.evaluate(nodes[0]!);
      } catch (error) {
        if (error instanceof FormulaError) return this.evaluate(nodes[1]!);
        throw error;
      }
    }
    if (name === 'and') return nodes.every((arg) => isTruthy(this.evaluate(arg)));
    if (name === 'or') return nodes.some((arg) => isTruthy(this.evaluate(arg)));
    const args = nodes.map((arg) => this.evaluate(arg));
    const arg = (index: number): FormulaValue => args[index] ?? null;
    const text = (index: number) => this.text(arg(index));
    const number = (index: number) => this.number(node, arg(index));
    const whole = (index: number) => this.whole(node, arg(index));
    const date = (index: number) => this.date(node, arg(index));
    const count = (index: number, fallback: number) => {
      const value = args[index] === undefined ? fallback : whole(index);
      if (value < 0) this.fail(node, `${name}() needs a count of 0 or more, got ${value}`);
      return value;
    };
    const digits = (index: number) => (args[index] === undefined ? 0 : whole(index));
    try {
      switch (name) {
        case 'upper':
          return text(0).toUpperCase();
        case 'lower':
          return text(0).toLowerCase();
        case 'proper':
          return properCase(text(0));
        case 'trim':
          return text(0).trim();
        case 'len': {
          const value = arg(0);
          if (Array.isArray(value)) return value.length;
          if (isRecord(value)) return Object.keys(value).length;
          return text(0).length;
        }
        case 'left':
          return text(0).slice(0, count(1, 1));
        case 'right': {
          const take = count(1, 1);
          return take === 0 ? '' : text(0).slice(-take);
        }
        case 'mid': {
          const start = whole(1);
          if (start < 1) this.fail(node, `mid() starts at character 1 or later, got ${start}`);
          return text(0).slice(start - 1, start - 1 + count(2, 0));
        }
        case 'replace':
        case 'substitute': {
          const find = text(1);
          return find === '' ? text(0) : text(0).split(find).join(text(2));
        }
        case 'contains':
          return text(0).includes(text(1));
        case 'startswith':
          return text(0).startsWith(text(1));
        case 'endswith':
          return text(0).endsWith(text(1));
        case 'concat':
          return args.map((value) => this.text(value)).join('');
        case 'format':
        case 'text':
          return this.format(node, arg(0), text(1), this.culture(node, args[2]));
        case 'round':
          return roundTo(number(0), digits(1), 'away');
        case 'roundup':
          return roundTo(number(0), digits(1), 'up');
        case 'rounddown':
          return roundTo(number(0), digits(1), 'down');
        case 'abs':
          return Math.abs(number(0));
        case 'min':
        case 'max': {
          const values = args.flatMap((value) => (Array.isArray(value) ? (value as FormulaValue[]) : [value])).map((value) => this.number(node, value));
          if (values.length === 0) this.fail(node, `${name}() has no numbers`);
          return name === 'min' ? Math.min(...values) : Math.max(...values);
        }
        case 'int':
          return Math.floor(number(0));
        case 'mod': {
          const divisor = number(1);
          if (divisor === 0) this.fail(node, 'division by zero');
          return clean(modulo(number(0), divisor));
        }
        case 'power': {
          const base = number(0);
          const exponent = number(1);
          if (base === 0 && exponent < 0) this.fail(node, 'division by zero');
          const result = base ** exponent;
          if (Number.isNaN(result)) this.fail(node, 'power() has no real result for these numbers');
          return clean(result);
        }
        case 'sqrt': {
          const value = number(0);
          if (value < 0) this.fail(node, 'sqrt() needs a number of 0 or more');
          return clean(Math.sqrt(value));
        }
        case 'value':
        case 'tonumber': {
          const value = arg(0);
          if (typeof value === 'number') return value;
          const culture = name === 'value' ? this.culture(node, args[1]) : undefined;
          if (culture) {
            const { group, decimal } = separators(culture);
            const normalized = text(0).trim().split(group).join('').split(decimal).join('.');
            if (!NUMBER_TEXT.test(normalized)) this.fail(node, `${name}() needs a number, got '${text(0)}'`);
            return clean(Number(normalized));
          }
          return number(0);
        }
        case 'totext':
          return text(0);
        case 'today':
          return wallClockDate(this.now.getUTCFullYear(), this.now.getUTCMonth() + 1, this.now.getUTCDate());
        case 'now':
          return new Date(this.now.getTime());
        case 'date': {
          const parts = args.map((_, index) => whole(index));
          const [year, month, day, hour = 0, minute = 0, second = 0] = parts as [number, number, number, number?, number?, number?];
          const valid =
            year >= 1 && year <= 9999 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59 && second >= 0 && second <= 59;
          if (!valid) this.fail(node, 'date() is not a valid date');
          return wallClockDate(year, month, day, hour, minute, second);
        }
        case 'adddays':
          return addMilliseconds(date(0), number(1) * 86_400_000);
        case 'addhours':
          return addMilliseconds(date(0), number(1) * 3_600_000);
        case 'addminutes':
          return addMilliseconds(date(0), number(1) * 60_000);
        case 'addmonths':
          return addMonths(date(0), whole(1));
        case 'addyears':
          return addMonths(date(0), whole(1) * 12);
        case 'year':
          return date(0).getUTCFullYear();
        case 'month':
          return date(0).getUTCMonth() + 1;
        case 'day':
          return date(0).getUTCDate();
        case 'hour':
          return date(0).getUTCHours();
        case 'minute':
          return date(0).getUTCMinutes();
        case 'weekday':
          return date(0).getUTCDay() || 7;
        case 'datediff':
          return this.dateDiff(node, date(0), date(1), args[2] === undefined ? 'days' : text(2).trim().toLowerCase());
        case 'not':
          return !isTruthy(arg(0));
        case 'isempty': {
          const value = arg(0);
          if (value === null) return true;
          if (Array.isArray(value)) return value.length === 0;
          if (isRecord(value)) return Object.keys(value).length === 0;
          return typeof value === 'string' && value.trim() === '';
        }
        default:
          return this.fail(node, `unknown function '${name}'`);
      }
    } catch (error) {
      if (error instanceof FormulaError) throw error;
      this.fail(node, error instanceof Error ? error.message : String(error));
    }
  }

  private format(node: Extract<FormulaNode, { kind: 'call' }>, value: FormulaValue, format: string, culture: string | undefined): string {
    const number = typeof value === 'boolean' || isDate(value) ? undefined : tryNumber(value);
    if (number !== undefined) return formatNumber(number, format, culture);
    const date = isDate(value) ? value : typeof value === 'string' ? parseDateText(value, this.now) : undefined;
    if (date) return formatDate(date, format, culture);
    this.fail(node, `${node.name}() needs a number or a date, got '${formulaValueToText(value)}'`);
  }

  private dateDiff(node: Extract<FormulaNode, { kind: 'call' }>, start: Date, end: Date, unit: string): number {
    const milliseconds = end.getTime() - start.getTime();
    switch (unit) {
      case 'days':
        return Math.trunc(milliseconds / 86_400_000);
      case 'hours':
        return Math.trunc(milliseconds / 3_600_000);
      case 'minutes':
        return Math.trunc(milliseconds / 60_000);
      case 'seconds':
        return Math.trunc(milliseconds / 1000);
      case 'months':
      case 'years': {
        let months = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
        // Within the month: compare day and time of day.
        const rest = (date: Date) => date.getTime() - wallClockDate(date.getUTCFullYear(), date.getUTCMonth() + 1, 1).getTime();
        if (months > 0 && rest(end) < rest(start)) months--;
        if (months < 0 && rest(end) > rest(start)) months++;
        return unit === 'months' ? months : Math.trunc(months / 12);
      }
      default:
        this.fail(node, 'datediff() unit is days, hours, minutes, seconds, months or years');
    }
  }
}

function modulo(a: number, b: number): number {
  return a - b * Math.floor(a / b);
}

function roundTo(value: number, digits: number, mode: 'away' | 'up' | 'down'): number {
  if (mode === 'away') {
    if (digits >= 0) return roundAway(value, digits);
    const factor = 10 ** -digits;
    return clean(roundAway(value / factor, 0) * factor);
  }
  const factor = 10 ** digits;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = (mode === 'up' ? Math.ceil(scaled) : Math.floor(scaled)) / factor;
  return clean(Math.sign(value) * rounded);
}

function properCase(text: string): string {
  let result = '';
  let previousLetter = false;
  for (const char of text) {
    const letter = /\p{L}/u.test(char);
    result += letter ? (previousLetter ? char.toLowerCase() : char.toUpperCase()) : char;
    previousLetter = letter;
  }
  return result;
}

function daysInMonth(year: number, month: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month === 2 ? (leap ? 29 : 28) : [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
}

function addMilliseconds(date: Date, milliseconds: number): Date {
  return new Date(date.getTime() + Math.round(milliseconds));
}

/** .NET AddMonths: the same day, or the last day of a shorter month. */
function addMonths(date: Date, months: number): Date {
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month = (((total % 12) + 12) % 12) + 1;
  const result = wallClockDate(year, month, Math.min(date.getUTCDate(), daysInMonth(year, month)), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
  return result;
}

/** Dates written as text: `now`, `2026-09-30`, `2026-09-30 14:30[:00]` (or with T), `09/30/2026`. */
export function parseDateText(text: string, now: Date = wallClockNow()): Date | undefined {
  const trimmed = text.trim();
  if (trimmed.toLowerCase() === 'now') return new Date(now.getTime());
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3})\d*)?)?)?$/.exec(trimmed);
  let parts: number[] | undefined;
  if (match) parts = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0), Number((match[7] ?? '0').padEnd(3, '0'))];
  else {
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(trimmed);
    if (match) parts = [Number(match[3]), Number(match[1]), Number(match[2]), Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0), 0];
  }
  if (!parts) return undefined;
  const [year, month, day, hour, minute, second, millisecond] = parts as [number, number, number, number, number, number, number];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59 || second > 59) return undefined;
  return wallClockDate(year, month, day, hour, minute, second, millisecond);
}

/** Truthiness of a condition (as the agent's ValueConverter.IsTruthy). */
function isTruthy(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') return value.length > 0 && value.toLowerCase() !== 'false' && value !== '0';
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * Comparison of two values: dates chronologically, true/false as text (ignoring case), numbers
 * (and number text) numerically, everything else as ordinal text. Empty is empty text.
 */
export function compareFormulaValues(left: FormulaValue, operator: string, right: FormulaValue): boolean {
  const a = left ?? '';
  const b = right ?? '';
  let order: number;
  if (isDate(a) && isDate(b)) order = Math.sign(a.getTime() - b.getTime());
  else if (typeof a === 'boolean' || typeof b === 'boolean') order = formulaValueToText(a).toLowerCase() === formulaValueToText(b).toLowerCase() ? 0 : 1;
  else {
    const x = tryNumber(a);
    const y = tryNumber(b);
    if (x !== undefined && y !== undefined) order = Math.sign(x - y);
    else {
      const p = formulaValueToText(a);
      const q = formulaValueToText(b);
      order = p === q ? 0 : p < q ? -1 : 1;
    }
  }
  switch (operator) {
    case '=':
    case '==':
      return order === 0;
    case '!=':
    case '<>':
      return order !== 0;
    case '<':
      return order < 0;
    case '>':
      return order > 0;
    case '<=':
      return order <= 0;
    default:
      return order >= 0;
  }
}

/** Calculates a formula (for previews in the editor). */
export function evaluateFormula(formula: string, options: EvaluateFormulaOptions): FormulaResult {
  const parsed = parseFormula(formula);
  if (!parsed.ok) return { ok: false, error: parsed.problem.message, start: parsed.problem.start, end: parsed.problem.end };
  try {
    return { ok: true, value: new Evaluator(formula, options).evaluate(parsed.node) };
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error: error.message, start: error.start, end: error.end };
    throw error;
  }
}

/**
 * The value a variable's written literal stands for (as the agent reads `set --value`): numbers,
 * true/false, dates (for datetime variables), JSON lists and records, otherwise the text.
 */
export function formulaSampleValue(text: string, type?: string): FormulaValue {
  const trimmed = text.trim();
  if (type === 'string') return text;
  if (type === 'datetime' || (type === undefined && /^\d{4}-\d{2}-\d{2}/.test(trimmed))) {
    const date = parseDateText(trimmed);
    if (date) return date;
  }
  if (trimmed === 'true' || trimmed === 'false') return trimmed === 'true';
  if (trimmed === 'null' || trimmed === '') return type === 'number' ? 0 : trimmed === '' ? text : null;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return JSON.parse(trimmed) as FormulaValue;
    } catch {
      return text;
    }
  }
  const digits = trimmed.replace(/^-/, '');
  const leadingZero = digits.length > 1 && digits[0] === '0' && digits[1] !== '.';
  return !leadingZero && /^-?\d+(?:\.\d+)?$/.test(trimmed) ? Number(trimmed) : text;
}
