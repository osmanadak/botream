import type { Command, CommandClause, CommandName, CommandParams } from '../types/commands.js';
import { BLOCK_END_KEYWORDS, DISABLED_PARAM } from './command-definitions.js';
import { cloneCommands } from './command-tree.js';
import { fallbackParamFor, type ElementKind } from './element-properties.js';
import { ELEMENT_CONDITIONS } from './screen-conditions.js';
import { isVariableReference } from './references.js';
import { NUMBER_LITERAL } from './values.js';

export interface SerializeOptions {
  /** Indentation per nesting level. Defaults to four spaces. */
  indent?: string;
}

const DEFAULT_INDENT = '    ';
const ESCAPES: Readonly<Record<string, string>> = { '`': '``', '"': '`"', '\n': '`n', '\t': '`t', '\r': '`r' };

/**
 * JSON literals (lists, dictionaries, data tables) read back unquoted even with spaces inside, as
 * long as they are on one line and contain nothing that looks like the next `--param:`.
 */
function isUnquotableJson(value: string): boolean {
  return /^[[{]/.test(value) && /[\]}]$/.test(value) && !/[\n\r\t`]/.test(value) && !/\s--[A-Za-z_][A-Za-z0-9_]*:/.test(value);
}

/**
 * Formulas (`=$a$ * 2`, `="Order " & $id$`) read back unquoted too, so their own quotes need no
 * escaping: one line, no trailing space, nothing that looks like the next `--param:`.
 */
function isUnquotableFormula(value: string): boolean {
  return value.startsWith('=') && !/[\n\r\t`]/.test(value) && !/\s$/.test(value) && !/\s--[A-Za-z_][A-Za-z0-9_]*:/.test(value);
}

/** Quotes a value only when it could not be read back unquoted. */
export function serializeValue(value: string): string {
  const needsQuotes = value === '' || (/\s/.test(value) && !isUnquotableJson(value) && !isUnquotableFormula(value)) || value.startsWith('"');
  if (!needsQuotes) return value;
  return `"${value.replace(/[`"\n\t\r]/g, (char) => ESCAPES[char] ?? char)}"`;
}

/** One DSL line for a command or clause header (no indentation). */
export function serializeCommandLine(keyword: string, params: CommandParams): string {
  const parts = [keyword];
  for (const [name, value] of Object.entries(params)) {
    parts.push(`--${name}:${serializeValue(value)}`);
  }
  return parts.join(' ');
}

function isBlock(command: Command): command is Command & { type: keyof typeof BLOCK_END_KEYWORDS } {
  return command.type in BLOCK_END_KEYWORDS;
}

/** Visits every emitted DSL line in order, with its nesting depth. Shared by serialization and line numbering. */
function walk(
  commands: readonly Command[],
  depth: number,
  visit: (text: string, depth: number, node: Command | CommandClause | null) => void,
): void {
  for (const command of commands) {
    const params = command.disabled ? { ...command.params, [DISABLED_PARAM]: 'true' } : command.params;
    visit(serializeCommandLine(command.type, params), depth, command);
    if (!isBlock(command)) continue;
    walk(command.body ?? [], depth + 1, visit);
    for (const clause of command.branches ?? []) {
      visit(serializeCommandLine(clause.type, clause.params), depth, clause);
      walk(clause.body, depth + 1, visit);
    }
    visit(BLOCK_END_KEYWORDS[command.type], depth, null);
  }
}

/** Converts the JSON command tree into canonical DSL text. */
export function serializeDsl(commands: readonly Command[], options: SerializeOptions = {}): string {
  const indent = options.indent ?? DEFAULT_INDENT;
  const lines: string[] = [];
  walk(commands, 0, (text, depth) => lines.push(indent.repeat(depth) + text));
  return lines.join('\n');
}

/**
 * The tree without disabled commands (a disabled block goes with everything inside it): what
 * an agent executes. Apply after withCanonicalLineNumbers so line numbers still match the text.
 */
export function withoutDisabled(commands: readonly Command[]): Command[] {
  return commands
    .filter((command) => !command.disabled)
    .map((command) => ({
      ...command,
      params: { ...command.params },
      ...(command.body ? { body: withoutDisabled(command.body) } : {}),
      ...(command.branches
        ? { branches: command.branches.map((clause) => ({ ...clause, params: { ...clause.params }, body: withoutDisabled(clause.body) })) }
        : {}),
    }));
}

/**
 * The tree with every `step` replaced by the commands inside it. Steps only group commands, so
 * this runs the same; agents that predate `step` can run the result. Apply after
 * withCanonicalLineNumbers so line numbers still match the text.
 */
export function withoutSteps(commands: readonly Command[]): Command[] {
  return commands.flatMap((command) =>
    command.type === 'step'
      ? withoutSteps(command.body ?? [])
      : [
          {
            ...command,
            ...(command.body ? { body: withoutSteps(command.body) } : {}),
            ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withoutSteps(clause.body) })) } : {}),
          },
        ],
  );
}

/** Element commands that run with fallback locators derived from their properties table. */
const ELEMENT_COMMANDS: Readonly<Record<string, ElementKind>> = { capture: 'web', desktop: 'desktop' };
const ELEMENT_WAITS: Readonly<Record<string, ElementKind>> = { element: 'web', elementgone: 'web', desktopelement: 'desktop', desktopelementgone: 'desktop' };

/**
 * The tree as an agent gets it for element commands (capture, desktop, element waits, element
 * conditions of if/elseif):
 * `--fallback` completed with the alternatives derived from `--properties` (see fallbackParamFor),
 * so a changed page or window is still found. Only for dispatch; the stored task keeps what the
 * author wrote.
 */
export function withFallbackLocators(commands: readonly Command[]): Command[] {
  return commands.map((command) => {
    const kind =
      ELEMENT_COMMANDS[command.type] ??
      (command.type === 'wait' && command.params.type ? ELEMENT_WAITS[command.params.type] : undefined) ??
      (command.type === 'if' && command.params.type ? ELEMENT_CONDITIONS[command.params.type] : undefined);
    const fallback = kind ? fallbackParamFor(command.params, kind) : undefined;
    return {
      ...command,
      ...(fallback !== undefined ? { params: { ...command.params, fallback } } : {}),
      ...(command.body ? { body: withFallbackLocators(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...withClauseFallback(clause), body: withFallbackLocators(clause.body) })) } : {}),
    };
  });
}

/** `elseif --type:elementexists…`: the clause's own element gets its fallback locators too. */
function withClauseFallback(clause: CommandClause): CommandClause {
  const kind = clause.type === 'elseif' && clause.params.type ? ELEMENT_CONDITIONS[clause.params.type] : undefined;
  const fallback = kind ? fallbackParamFor(clause.params, kind) : undefined;
  return fallback !== undefined ? { ...clause, params: { ...clause.params, fallback } } : clause;
}

/** The typed data commands; each action is the `variable` action of the same name. */
export const DATA_COMMANDS: readonly CommandName[] = ['string', 'number', 'boolean', 'list', 'dictionary', 'datetime', 'datatable'];

/**
 * The tree as agents run it: the typed data commands (string, number, list…) become the
 * `variable` command with the same action and params, which every agent knows. Only for
 * dispatch; the stored task keeps what the author wrote.
 */
export function withVariableCommands(commands: readonly Command[]): Command[] {
  return commands.map((command) => ({
    ...command,
    ...(DATA_COMMANDS.includes(command.type) ? { type: 'variable' as const } : {}),
    ...(command.body ? { body: withVariableCommands(command.body) } : {}),
    ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withVariableCommands(clause.body) })) } : {}),
  }));
}

/**
 * The condition of one `case` as `if`/`elseif` params: text equality (with the switch's
 * --ignorecase), or, for a number case of a lone `$variable$`, an expression, which compares
 * numbers as numbers (1 = 1.0).
 */
function caseCondition(value: string, caseValue: string, ignoreCase: string | undefined): CommandParams {
  if (NUMBER_LITERAL.test(caseValue.trim()) && isVariableReference(value.trim())) {
    return { condition: `${value.trim()} = ${caseValue.trim()}` };
  }
  return { type: 'string', left: value, operator: 'equals', right: caseValue, ...(ignoreCase && ignoreCase !== 'false' ? { ignorecase: ignoreCase } : {}) };
}

/**
 * `switch` as the `if` every agent runs: the first case is the if's condition (the if keeps the
 * switch's id and line), every further case an `elseif` and `default` the `else` (each keeping
 * its section's id and line), so logs, errors and breakpoints still point at the editor's lines.
 */
function switchToIf(command: Command): Command {
  const value = command.params.value ?? '';
  const branches = command.branches ?? [];
  const cases = branches.filter((clause) => clause.type === 'case');
  const fallback = branches.find((clause) => clause.type === 'default');
  const [first, ...rest] = cases;
  return {
    id: command.id,
    ...(command.line !== undefined ? { line: command.line } : {}),
    ...(command.disabled ? { disabled: true } : {}),
    type: 'if',
    // No case: only the default section (if any) runs.
    params: first ? caseCondition(value, first.params.value ?? '', command.params.ignorecase) : { condition: fallback ? 'true' : 'false' },
    body: first ? first.body : (fallback?.body ?? []),
    branches: [
      ...rest.map((clause): CommandClause => ({ ...clause, type: 'elseif', params: caseCondition(value, clause.params.value ?? '', command.params.ignorecase) })),
      ...(first && fallback ? [{ ...fallback, type: 'else' as const, params: {} }] : []),
    ],
  };
}

/**
 * The tree as agents run it: every `switch` becomes the `if`/`elseif`/`else` it stands for (see
 * switchToIf), so agents that predate `switch` run it too. Only for dispatch; the stored task keeps
 * the switch. Apply after withCanonicalLineNumbers.
 */
export function withSwitchAsIf(commands: readonly Command[]): Command[] {
  return commands.map((command) => {
    const inner: Command = {
      ...command,
      ...(command.body ? { body: withSwitchAsIf(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withSwitchAsIf(clause.body) })) } : {}),
    };
    return command.type === 'switch' ? switchToIf(inner) : inner;
  });
}

/**
 * The tree as agents run it: every `loop --type:times --times:N` becomes the range loop from 1 to
 * N (no loop variable; --index still gives the round's position from 0), which every agent runs.
 * Only for dispatch; the stored task keeps the times loop.
 */
export function withTimesLoopsAsRange(commands: readonly Command[]): Command[] {
  return commands.map((command) => {
    const { times, type, ...rest } = command.params;
    return {
      ...command,
      ...(command.type === 'loop' && type === 'times' ? { params: { ...rest, type: 'range', from: '1', to: times ?? '0' } } : {}),
      ...(command.body ? { body: withTimesLoopsAsRange(command.body) } : {}),
      ...(command.branches ? { branches: command.branches.map((clause) => ({ ...clause, body: withTimesLoopsAsRange(clause.body) })) } : {}),
    };
  });
}

/**
 * Agent capability (sent in its handshake) for the flow features agents run themselves: the
 * `retry` block and `loop --index` / `loop --check:after`. Older agents would fail on retry and
 * silently ignore the loop params, so the server does not send them such tasks.
 */
export const FLOW_BLOCKS_CAPABILITY = 'flow-blocks';

/**
 * The first feature in a tree that needs an agent with {@link FLOW_BLOCKS_CAPABILITY}, in words
 * (e.g. "the retry block on line 4"), or null when any agent can run it. Disabled commands are
 * ignored.
 */
export function flowFeatureNeedingNewAgent(commands: readonly Command[]): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    const where = command.line ? ` on line ${command.line}` : '';
    if (command.type === 'retry') return `the retry block${where}`;
    if (command.type === 'loop' && command.params.index !== undefined) return `loop --index${where}`;
    if (command.type === 'loop' && command.params.type === 'condition' && command.params.check !== undefined && command.params.check !== 'before') {
      return `loop --check:after${where}`;
    }
    const inner = flowFeatureNeedingNewAgent([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
    if (inner) return inner;
  }
  return null;
}

/**
 * Returns a copy of the tree with `line` set to each node's line in the canonical DSL text.
 * Used before execution so agent logs and `$error.CommandLine` match what the user sees.
 */
export function withCanonicalLineNumbers(commands: readonly Command[]): Command[] {
  const copy = cloneCommands(commands);
  let lineNumber = 0;
  walk(copy, 0, (_text, _depth, node) => {
    lineNumber++;
    if (node) node.line = lineNumber;
  });
  return copy;
}
