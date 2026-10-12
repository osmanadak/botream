/**
 * Older spellings of commands that tasks may still carry. They are converted when a task is
 * parsed or read from storage, so editors and agents only ever see the current form.
 */
import type { Command, CommandName } from '../types/commands.js';
import { escapeLeadingEqualsInCommands } from './formulas.js';
import { upgradeCommandReferences } from './references.js';
import { collectVariables } from './variables.js';

/** Syntax version stored with every task version; see {@link upgradeStoredCommands}. */
export const TASK_SYNTAX_VERSION = 5;

/** Action values renamed per command: old name → current name. */
const RENAMED_ACTIONS: Partial<Record<CommandName, Readonly<Record<string, string>>>> = {
  // "type" replaced the element's text rather than typing into it: the name says so now.
  capture: { type: 'settext' },
  desktop: { type: 'settext' },
};

/** Renamed actions in their current spelling; everything else unchanged (new objects only where needed). */
export function upgradeLegacyActions(commands: readonly Command[]): Command[] {
  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => {
      const renamed = RENAMED_ACTIONS[command.type]?.[command.params.action?.toLowerCase() ?? ''];
      const body = command.body ? visit(command.body) : undefined;
      const branches = command.branches?.map((clause) => ({ ...clause, body: visit(clause.body) }));
      return {
        ...command,
        ...(renamed ? { params: { ...command.params, action: renamed } } : {}),
        ...(body ? { body } : {}),
        ...(branches ? { branches } : {}),
      };
    });
  return visit(commands);
}

/** A reference to the error variable every catch used to fill by itself: $error$, $error.Message$… */
const ERROR_REFERENCE = /\$error[.$[]/i;

/**
 * Tasks from before catch declared its error variable: the catch filled a built-in `$error$`.
 * When such a task uses `$error…$` (and declares no `error` of its own), every catch without
 * `--error` gets `--error:error`, so it works as it did.
 */
export function declareCaughtErrors(commands: readonly Command[]): Command[] {
  if (!ERROR_REFERENCE.test(JSON.stringify(commands))) return [...commands];
  if (collectVariables(commands).some((variable) => variable.commandId && variable.name.toLowerCase() === 'error')) return [...commands];
  const visit = (list: readonly Command[]): Command[] =>
    list.map((command) => {
      const body = command.body ? visit(command.body) : undefined;
      const branches = command.branches?.map((clause) => ({
        ...clause,
        ...(clause.type === 'catch' && !clause.params.error ? { params: { error: 'error', ...clause.params } } : {}),
        body: visit(clause.body),
      }));
      return { ...command, ...(body ? { body } : {}), ...(branches ? { branches } : {}) };
    });
  return visit(commands);
}

/**
 * Commands stored with an older syntax version brought up to date: 1 → enclosed variable
 * references (`$name$`), 2 → renamed actions, 3 → catch declares its error variable, 4 → values
 * starting with `=` escaped (`'=…`), as they are text, not formulas. Stored rows are not changed
 * (versions are immutable).
 */
export function upgradeStoredCommands(commands: readonly Command[], syntaxVersion: number): Command[] {
  let upgraded: Command[] = [...commands];
  if (syntaxVersion < 2) upgraded = upgradeCommandReferences(upgraded);
  if (syntaxVersion < 3) upgraded = upgradeLegacyActions(upgraded);
  if (syntaxVersion < 4) upgraded = declareCaughtErrors(upgraded);
  if (syntaxVersion < 5) upgraded = escapeLeadingEqualsInCommands(upgraded);
  return upgraded;
}
