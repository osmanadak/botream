import type { ClauseName, Command, CommandName, CommandParams } from '../types/commands.js';
import { getSpecParams, specFor } from './command-definitions.js';

/**
 * Variable references are enclosed in dollar signs: `$name$`, `$record.Property$`, `$list[0]$`,
 * `$row.Items[2].Name$`. Anything else with a `$` is plain text, so `US$ 5`, `$` alone or a
 * JavaScript `$foo` never turn into references by accident.
 *
 * Tasks saved before this syntax used an open form (`$name`); they are upgraded when read
 * (see {@link upgradeCommandReferences}) and agents that only know the open form get commands
 * converted back (see {@link downgradeCommandReferences}).
 */

/** Name plus property/index path, without the dollar signs. */
const REFERENCE_BODY = '[A-Za-z_][A-Za-z0-9_]*(?:\\.[A-Za-z_][A-Za-z0-9_]*|\\[\\d+\\])*';

/**
 * The task syntax agents are told about (`task:execute` variableSyntax): 1 = open `$name`,
 * 2 = enclosed `$name$`, 3 = enclosed and catch declares its error variable (`--error`), so the
 * agent no longer fills a built-in `$error$`.
 */
export const VARIABLE_SYNTAX_VERSION = 3;

/** Agent capability (sent in its handshake) for enclosed references. */
export const ENCLOSED_VARIABLES_CAPABILITY = 'enclosed-variables';

/** A whole value that is exactly one reference, e.g. `$items$` or `$order.Total$`. */
export const VARIABLE_REFERENCE_PATTERN = new RegExp(`^\\$${REFERENCE_BODY}\\$$`);

/** Every reference in a text (global; reset `lastIndex` or use {@link findReferences}). */
const REFERENCES = new RegExp(`\\$(${REFERENCE_BODY})\\$`, 'g');

export interface ReferenceMatch {
  /** Full text, e.g. `$order.Total$`. */
  text: string;
  /** Variable name, e.g. `order`. */
  name: string;
  /** Property/index path after the name, e.g. `.Total` (empty for a plain variable). */
  path: string;
  start: number;
  end: number;
}

/** `$name$` (plus an optional `.Property` / `[0]` path). */
export function referenceTo(name: string, path = ''): string {
  return `$${name}${path}$`;
}

/** True when the whole value is one reference (it keeps its type at run time). */
export function isVariableReference(value: string): boolean {
  return VARIABLE_REFERENCE_PATTERN.test(value);
}

/** The variable name of a lone reference (`$items$` → `items`), or undefined. */
export function referencedName(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || !isVariableReference(trimmed)) return undefined;
  return /^\$([A-Za-z_][A-Za-z0-9_]*)/.exec(trimmed)?.[1];
}

export function findReferences(text: string): ReferenceMatch[] {
  const matches: ReferenceMatch[] = [];
  for (const match of text.matchAll(REFERENCES)) {
    const body = match[1]!;
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(body)![0];
    matches.push({ text: match[0], name, path: body.slice(name.length), start: match.index, end: match.index + match[0].length });
  }
  return matches;
}

/** Replaces every reference with the callback's result. */
export function replaceReferences(text: string, replace: (match: ReferenceMatch) => string): string {
  if (!text.includes('$')) return text;
  let result = '';
  let last = 0;
  for (const match of findReferences(text)) {
    result += text.slice(last, match.start) + replace(match);
    last = match.end;
  }
  return result + text.slice(last);
}

/**
 * Open references (`$name` not closed by `$`) in a text, e.g. text written in the old syntax
 * or a reference whose closing `$` was forgotten.
 */
export function findOpenReferences(text: string): ReferenceMatch[] {
  const open: ReferenceMatch[] = [];
  const closed = findReferences(text);
  const pattern = new RegExp(`\\$(${REFERENCE_BODY})`, 'g');
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    // Part of a closed reference (its opening or closing dollar)?
    if (closed.some((reference) => start >= reference.start && start < reference.end)) continue;
    const body = match[1]!;
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(body)![0];
    open.push({ text: match[0], name, path: body.slice(name.length), start, end: start + match[0].length });
  }
  return open;
}

// ─── Old syntax (`$name`) ─────────────────────────────────────────────

/** A reference, open or (with the closing group) already enclosed. */
const ANY_REFERENCES = new RegExp(`\\$(${REFERENCE_BODY})(\\$)?`, 'g');

/** `$name` → `$name$` in a text written in the old syntax; enclosed references stay as they are. */
export function upgradeReferences(text: string): string {
  return text.includes('$') ? text.replace(ANY_REFERENCES, (match: string, body: string, closing?: string) => (closing ? match : `$${body}$`)) : text;
}

/** `$name$` → `$name` for agents that only understand the old syntax. */
export function downgradeReferences(text: string): string {
  return replaceReferences(text, (match) => `$${match.name}${match.path}`);
}

/** Params whose value is source code (javascript --code): their `$` belongs to the script. */
export function codeParamNames(type: CommandName | ClauseName, params: CommandParams): Set<string> {
  const spec = specFor(type);
  const discriminator = spec.discriminator?.param;
  const definitions = getSpecParams(spec, discriminator ? params[discriminator] : undefined);
  return new Set(definitions.filter((param) => param.language).map((param) => param.name));
}

/** Applies `convert` to every param value of every command and clause, code excepted. */
export function mapCommandText(commands: readonly Command[], convert: (text: string) => string): Command[] {
  const mapParams = (type: CommandName | ClauseName, params: CommandParams): CommandParams => {
    const code = codeParamNames(type, params);
    return Object.fromEntries(Object.entries(params).map(([key, value]) => [key, code.has(key) ? value : convert(value)]));
  };
  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => ({
      ...command,
      params: mapParams(command.type, command.params),
      ...(command.body ? { body: visit(command.body) } : {}),
      ...(command.branches
        ? { branches: command.branches.map((clause) => ({ ...clause, params: mapParams(clause.type, clause.params), body: visit(clause.body) })) }
        : {}),
    }));
  return visit(commands);
}

/** Commands saved with the open syntax (version 1) → enclosed references. */
export function upgradeCommandReferences(commands: readonly Command[]): Command[] {
  return mapCommandText(commands, upgradeReferences);
}

/** Enclosed references → the open syntax, for agents without {@link ENCLOSED_VARIABLES_CAPABILITY}. */
export function downgradeCommandReferences(commands: readonly Command[]): Command[] {
  return mapCommandText(commands, downgradeReferences);
}
