import type { Command, CommandName, ParamDefinition } from '../types/commands.js';
import { COMMAND_DEFINITIONS, isCommandName } from './command-definitions.js';

/**
 * Task-level error handling: the `onerror` block (the task's error handler) and the per-command
 * "on error" option (`--onerror:continue`, `--errorto:var`). Like `--disabled`, the option is a
 * reserved param every simple command accepts; it is not part of the command definitions.
 */

/** Reserved param: what happens when the command fails (`stop`, the default, or `continue`). */
export const ON_ERROR_PARAM = 'onerror';

/** Reserved param: with `--onerror:continue`, the variable that receives the error record. */
export const ERROR_TO_PARAM = 'errorto';

export const ON_ERROR_VALUES = ['stop', 'continue'] as const;
export type OnErrorValue = (typeof ON_ERROR_VALUES)[number];

/** The reserved params of the "on error" option, as editors and the validator see them. */
export const ERROR_OPTION_PARAMS: readonly ParamDefinition[] = [
  {
    name: ON_ERROR_PARAM,
    kind: 'enum',
    values: ON_ERROR_VALUES,
    default: 'stop',
    description:
      'stop: a failure of this command fails the task (a catch or the task error handler may handle it); continue: the failure is logged as a warning and the task goes on with the next command (after the --retry attempts)',
  },
  {
    name: ERROR_TO_PARAM,
    kind: 'identifier',
    description:
      'With --onerror:continue: variable that receives the error as a record (Message, Type, CommandLine, CommandType, Timestamp), or nothing when the command went through',
  },
];

/** Simple commands the option makes no sense on: they cannot fail, or failing is their purpose. */
const WITHOUT_ERROR_OPTION: ReadonlySet<CommandName> = new Set<CommandName>(['comment', 'input', 'output', 'break', 'continue', 'throw']);

/** Whether a command accepts `--onerror` / `--errorto`: every simple command but those above. Blocks use try or onerror. */
export function acceptsErrorOption(type: CommandName): boolean {
  return isCommandName(type) && COMMAND_DEFINITIONS[type].kind === 'simple' && !WITHOUT_ERROR_OPTION.has(type);
}

/** Whether a command goes on after a failure (`--onerror:continue`). */
export function continuesOnError(command: Pick<Command, 'type' | 'params'>): boolean {
  return acceptsErrorOption(command.type) && command.params[ON_ERROR_PARAM]?.trim().toLowerCase() === 'continue';
}

/** The task's error handler: the first enabled `onerror` block of the main level, if any. */
export function findErrorHandler(commands: readonly Command[]): Command | undefined {
  return commands.find((command) => command.type === 'onerror' && !command.disabled);
}

/**
 * Agent capability (sent in its handshake) for the `onerror` block and `--onerror:continue`.
 * Older agents would skip neither correctly (an unknown block fails, the option is ignored), so
 * the server does not send them such tasks.
 */
export const ERROR_HANDLING_CAPABILITY = 'error-handling';

/**
 * The first use of task-level error handling in a tree, in words (e.g. "the task error handler
 * (onerror) on line 12"), or null when any agent can run the tree. Disabled commands are ignored.
 */
export function errorHandlingNeedingNewAgent(commands: readonly Command[]): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    const where = command.line ? ` on line ${command.line}` : '';
    if (command.type === 'onerror') return `the task error handler (onerror)${where}`;
    if (continuesOnError(command)) return `--onerror:continue${where}`;
    const inner = errorHandlingNeedingNewAgent([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
    if (inner) return inner;
  }
  return null;
}
