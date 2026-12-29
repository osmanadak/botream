/**
 * Condition expressions (`if --condition`, `elseif`, `loop --type:condition`, `retry --until`) as
 * the editor's condition builder shows them: groups joined by and/or, holding conditions and
 * further groups. The agent evaluates the text (Botream.Agent.Execution/Expressions/ConditionEvaluator.cs);
 * the tokenizer and grammar here follow it exactly, so what it reads the same way:
 *
 * ```
 * or      := and ('or' and)*
 * and     := not ('and' not)*
 * not     := '!' not | compare
 * compare := operand (('=' | '!=' | '>' | '<' | '>=' | '<=' | contains | startswith | endswith | matches) operand)?
 * operand := '(' or ')' | "text" | number | true | false | null | $reference$ | bareword
 * ```
 */

import { VARIABLE_REFERENCE_PATTERN } from './references.js';

/** How the conditions of a group combine: all of them (and) or any of them (or). */
export type ConditionJoin = 'and' | 'or';

export const CONDITION_OPERATORS = [
  '=',
  '!=',
  '>',
  '<',
  '>=',
  '<=',
  'contains',
  'notcontains',
  'startswith',
  'endswith',
  'matches',
  'isempty',
  'isnotempty',
  'istrue',
  'isfalse',
] as const;
export type ConditionOperator = (typeof CONDITION_OPERATORS)[number];

/** Operators that test the left value alone (no right value). */
export const UNARY_CONDITION_OPERATORS: readonly ConditionOperator[] = ['isempty', 'isnotempty', 'istrue', 'isfalse'];

/** One test: `$total$ > 100`. Values are written as in a param: `$variable$`, a number, or text. */
export interface ConditionRule {
  kind: 'rule';
  left: string;
  operator: ConditionOperator;
  /** Not used by the unary operators. */
  right: string;
}

/** Conditions and groups joined by and/or; a group inside another is written in parentheses. */
export interface ConditionGroup {
  kind: 'group';
  join: ConditionJoin;
  items: ConditionItem[];
}

export type ConditionItem = ConditionRule | ConditionGroup;

// ─── Tokenizer and parser (as the agent's) ─────────────────────────────

type TokenKind = 'text' | 'number' | 'reference' | 'word' | 'operator' | 'open' | 'close';

interface Token {
  kind: TokenKind;
  value: string;
}

const TEXT_OPERATORS = new Set(['contains', 'startswith', 'endswith', 'matches']);
/** What .NET's decimal.TryParse(NumberStyles.Float, invariant) accepts, near enough for telling numbers from words. */
const NUMBER_TOKEN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const WORD_END = '=!<>()"';

class ConditionSyntaxError extends Error {}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const c = input[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(' || c === ')') {
      tokens.push({ kind: c === '(' ? 'open' : 'close', value: c });
      i++;
      continue;
    }
    if (c === '"') {
      const end = input.indexOf('"', i + 1);
      if (end < 0) throw new ConditionSyntaxError(`Unterminated string in condition: ${input}`);
      tokens.push({ kind: 'text', value: input.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    if ('=!<>'.includes(c)) {
      const two = input.slice(i, i + 2);
      const op = two === '!=' || two === '>=' || two === '<=' ? two : c;
      tokens.push({ kind: 'operator', value: op });
      i += op.length;
      continue;
    }
    const start = i;
    while (i < input.length && !/\s/.test(input[i]!) && !WORD_END.includes(input[i]!)) i++;
    const word = input.slice(start, i);
    tokens.push({ kind: VARIABLE_REFERENCE_PATTERN.test(word) ? 'reference' : NUMBER_TOKEN.test(word) ? 'number' : 'word', value: word });
  }
  return tokens;
}

type Expression =
  | { kind: 'or' | 'and'; items: Expression[] }
  | { kind: 'not'; inner: Expression }
  | { kind: 'compare'; left: Expression; operator: string; right: Expression }
  | { kind: 'value'; token: Token };

class Parser {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly source: string,
  ) {}

  private get peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private isKeyword(keyword: string): boolean {
    const token = this.peek;
    return token?.kind === 'word' && token.value.toLowerCase() === keyword;
  }

  expectEnd(): void {
    const token = this.peek;
    if (token) throw new ConditionSyntaxError(`Unexpected '${token.value}' in condition: ${this.source}`);
  }

  parseOr(): Expression {
    return this.chain('or', () => this.parseAnd());
  }

  private parseAnd(): Expression {
    return this.chain('and', () => this.parseNot());
  }

  private chain(keyword: 'or' | 'and', next: () => Expression): Expression {
    const items = [next()];
    while (this.isKeyword(keyword)) {
      this.position++;
      items.push(next());
    }
    return items.length === 1 ? items[0]! : { kind: keyword, items };
  }

  private parseNot(): Expression {
    const token = this.peek;
    if (token?.kind === 'operator' && token.value === '!') {
      this.position++;
      return { kind: 'not', inner: this.parseNot() };
    }
    return this.parseCompare();
  }

  private parseCompare(): Expression {
    const left = this.parseOperand();
    const token = this.peek;
    const operator =
      token?.kind === 'operator' && token.value !== '!'
        ? token.value
        : token?.kind === 'word' && TEXT_OPERATORS.has(token.value.toLowerCase())
          ? token.value.toLowerCase()
          : undefined;
    if (operator === undefined) return left;
    this.position++;
    return { kind: 'compare', left, operator, right: this.parseOperand() };
  }

  private parseOperand(): Expression {
    const token = this.peek;
    if (!token) throw new ConditionSyntaxError(`Incomplete condition: ${this.source}`);
    this.position++;
    if (token.kind === 'open') {
      const inner = this.parseOr();
      if (this.peek?.kind !== 'close') throw new ConditionSyntaxError(`Missing ')' in condition: ${this.source}`);
      this.position++;
      return inner;
    }
    if (token.kind === 'close' || token.kind === 'operator') throw new ConditionSyntaxError(`Unexpected '${token.value}' in condition: ${this.source}`);
    return { kind: 'value', token };
  }
}

function parseExpression(text: string): Expression {
  const parser = new Parser(tokenize(text), text);
  const expression = parser.parseOr();
  parser.expectEnd();
  return expression;
}

/** What the agent would refuse in a condition expression (as it would say it), or null when it reads it. */
export function conditionSyntaxError(text: string): string | null {
  try {
    parseExpression(text);
    return null;
  } catch (error) {
    if (error instanceof ConditionSyntaxError) return error.message;
    throw error;
  }
}

// ─── Expression ⇄ builder ──────────────────────────────────────────────

/** A value as the builder shows it: text without its quotes, everything else as written. */
function valueText(expression: Expression): string | undefined {
  return expression.kind === 'value' ? expression.token.value : undefined;
}

function toRule(expression: Expression): ConditionRule | undefined {
  if (expression.kind === 'value') return { kind: 'rule', left: expression.token.value, operator: 'istrue', right: '' };
  if (expression.kind === 'not') {
    const inner = expression.inner;
    if (inner.kind === 'value') return { kind: 'rule', left: inner.token.value, operator: 'isfalse', right: '' };
    if (inner.kind === 'compare' && inner.operator === 'contains') {
      const rule = toRule(inner);
      return rule && { ...rule, operator: 'notcontains' };
    }
    return undefined;
  }
  if (expression.kind !== 'compare') return undefined;
  const left = valueText(expression.left);
  const right = valueText(expression.right);
  if (left === undefined || right === undefined) return undefined;
  const emptyText = expression.right.kind === 'value' && expression.right.token.kind === 'text' && right === '';
  if (emptyText && expression.operator === '=') return { kind: 'rule', left, operator: 'isempty', right: '' };
  if (emptyText && expression.operator === '!=') return { kind: 'rule', left, operator: 'isnotempty', right: '' };
  return { kind: 'rule', left, operator: expression.operator as ConditionOperator, right };
}

function toItem(expression: Expression): ConditionItem | undefined {
  if (expression.kind === 'and' || expression.kind === 'or') {
    const items = expression.items.map(toItem);
    return items.every((item): item is ConditionItem => item !== undefined) ? { kind: 'group', join: expression.kind, items } : undefined;
  }
  return toRule(expression);
}

/**
 * Reads a condition expression as groups and conditions. Empty text is an empty "and" group. An
 * expression the builder cannot show (`!` before a group, a group compared with a value) or that
 * the agent would refuse gives an error: edit it as text.
 */
export function parseConditionGroup(text: string | undefined): { group: ConditionGroup } | { error: string } {
  if (!text?.trim()) return { group: { kind: 'group', join: 'and', items: [] } };
  let expression: Expression;
  try {
    expression = parseExpression(text);
  } catch (error) {
    if (error instanceof ConditionSyntaxError) return { error: error.message };
    throw error;
  }
  const item = toItem(expression);
  if (!item) return { error: 'This condition can only be edited as text' };
  return { group: item.kind === 'group' ? item : { kind: 'group', join: 'and', items: [item] } };
}

const KEYWORDS = new Set(['true', 'false', 'null']);

/** A value as the expression needs it: references, numbers, true/false/null as they are; other text in quotes. */
export function formatConditionValue(value: string): string {
  if (VARIABLE_REFERENCE_PATTERN.test(value) || NUMBER_TOKEN.test(value) || KEYWORDS.has(value.toLowerCase())) return value;
  return `"${value}"`;
}

/** A value the expression cannot hold: text cannot contain a double quote (there is no escape). */
export function conditionValueError(value: string): string | null {
  return value.includes('"') ? 'A condition value cannot contain a double quote (")' : null;
}

function formatRule(rule: ConditionRule): string | undefined {
  if (!rule.left.trim()) return undefined;
  const left = formatConditionValue(rule.left);
  const right = formatConditionValue(rule.right);
  switch (rule.operator) {
    case 'istrue':
      return left;
    case 'isfalse':
      return `!${left}`;
    case 'isempty':
      return `${left} = ""`;
    case 'isnotempty':
      return `${left} != ""`;
    case 'notcontains':
      return `!(${left} contains ${right})`;
    default:
      return `${left} ${rule.operator} ${right}`;
  }
}

function formatItems(group: ConditionGroup, nested: boolean): string | undefined {
  const parts = group.items
    .map((item) => (item.kind === 'rule' ? formatRule(item) : formatItems(item, true)))
    .filter((part): part is string => part !== undefined);
  if (parts.length === 0) return undefined;
  const joined = parts.join(` ${group.join} `);
  return nested && parts.length > 1 ? `(${joined})` : joined;
}

/**
 * Writes groups and conditions as an expression (the inverse of {@link parseConditionGroup}).
 * Conditions without a left value and empty groups are left out; undefined when nothing is left.
 */
export function formatConditionGroup(group: ConditionGroup): string | undefined {
  return formatItems(group, false);
}
