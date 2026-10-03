/**
 * Older spellings of commands that tasks may still carry. They are converted when a task is
 * parsed or read from storage, so editors and agents only ever see the current form.
 */
import type { Command, CommandName } from '../types/commands.js';
import { upgradeCommandReferences } from './references.js';

/** Syntax version stored with every task version; see {@link upgradeStoredCommands}. */
export const TASK_SYNTAX_VERSION = 3;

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

/**
 * Commands stored with an older syntax version brought up to date: 1 → enclosed variable
 * references (`$name$`), 2 → renamed actions. Stored rows are not changed (versions are immutable).
 */
export function upgradeStoredCommands(commands: readonly Command[], syntaxVersion: number): Command[] {
  let upgraded: Command[] = [...commands];
  if (syntaxVersion < 2) upgraded = upgradeCommandReferences(upgraded);
  if (syntaxVersion < 3) upgraded = upgradeLegacyActions(upgraded);
  return upgraded;
}
