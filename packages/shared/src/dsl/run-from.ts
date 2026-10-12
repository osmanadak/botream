import type { Command } from '../types/commands.js';
import { cloneCommands } from './command-tree.js';

/**
 * "Run from here": a run that starts at a command of the task's main level — at the top, or
 * inside steps only (steps just group commands). Commands inside if, loop or try cannot be a
 * starting point: their block's condition, iteration or error handling would be skipped.
 */

/** Commands of the main level in run order, steps opened up. */
function mainLevel(commands: readonly Command[]): Command[] {
  return commands.flatMap((command) => (command.type === 'step' ? mainLevel(command.body ?? []) : [command]));
}

/** The main-level command a run starting at `id` begins with (a step starts at its first command), or null. */
function startCommand(commands: readonly Command[], id: string): Command | null {
  for (const command of commands) {
    if (command.id === id) return command.type === 'step' ? (mainLevel(command.body ?? []).find((child) => !child.disabled) ?? null) : command;
    if (command.type === 'step') {
      const inside = startCommand(command.body ?? [], id);
      if (inside) return inside;
    }
  }
  return null;
}

/** True when a run can start at this command (or step): it is on the main level and enabled. */
export function canRunFrom(commands: readonly Command[], id: string): boolean {
  const start = startCommand(commands, id);
  // The task error handler only runs after an error, never as a starting point.
  return start !== null && !start.disabled && start.type !== 'onerror' && !isInsideDisabledStep(commands, id);
}

function isInsideDisabledStep(commands: readonly Command[], id: string, disabled = false): boolean {
  for (const command of commands) {
    if (command.id === id) return disabled || command.disabled === true;
    if (command.type === 'step' && isInsideDisabledStep(command.body ?? [], id, disabled || command.disabled === true)) return true;
  }
  return false;
}

/**
 * Declarations still run when they come before the starting point, so the commands after it
 * find their variables: `input`, `output` and `set` with a `--type`.
 */
export function isDeclaration(command: Command): boolean {
  return command.type === 'input' || command.type === 'output' || (command.type === 'set' && command.params.type !== undefined);
}

/**
 * The task as it runs from `id`: every main-level command before it is disabled, declarations
 * excepted. Null when the run cannot start there (see {@link canRunFrom}). Line numbers and ids
 * are kept, so logs and breakpoints still point at the editor's lines.
 */
export function runFrom(commands: readonly Command[], id: string): Command[] | null {
  if (!canRunFrom(commands, id)) return null;
  const next = cloneCommands(commands);
  const start = startCommand(next, id)!;
  for (const command of mainLevel(next)) {
    if (command === start) break;
    // The task error handler stays: it still handles the errors of the commands that run.
    if (!isDeclaration(command) && command.type !== 'onerror') command.disabled = true;
  }
  return next;
}
