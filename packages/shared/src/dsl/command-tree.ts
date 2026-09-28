import type { ClauseName, Command, CommandClause, CommandName, CommandParams } from '../types/commands.js';
import { CLAUSE_DEFINITIONS, COMMAND_DEFINITIONS } from './command-definitions.js';

/**
 * Immutable operations on the command tree, shared by the blocks editor and tests.
 *
 * A *container* is a list of commands, identified by its owner:
 * `null` = root, a command id = that block's body, a clause id = that clause's body.
 */
export type ContainerId = string | null;

export interface TreeLocation {
  container: ContainerId;
  index: number;
}

export interface FoundNode {
  node: Command | CommandClause;
  /** Container of a command; for clauses, the owning block's id. */
  container: ContainerId;
  index: number;
  depth: number;
  isClause: boolean;
}

export function cloneCommands(commands: readonly Command[]): Command[] {
  return commands.map((command) => ({
    ...command,
    params: { ...command.params },
    ...(command.body ? { body: cloneCommands(command.body) } : {}),
    ...(command.branches
      ? {
          branches: command.branches.map((clause) => ({
            ...clause,
            params: { ...clause.params },
            body: cloneCommands(clause.body),
          })),
        }
      : {}),
  }));
}

/** Depth-first search for a command or clause by id. */
export function findNode(commands: readonly Command[], id: string): FoundNode | null {
  const search = (list: readonly Command[], container: ContainerId, depth: number): FoundNode | null => {
    for (const [index, command] of list.entries()) {
      if (command.id === id) return { node: command, container, index, depth, isClause: false };
      if (command.body) {
        const found = search(command.body, command.id, depth + 1);
        if (found) return found;
      }
      for (const [clauseIndex, clause] of (command.branches ?? []).entries()) {
        if (clause.id === id) return { node: clause, container: command.id, index: clauseIndex, depth, isClause: true };
        const found = search(clause.body, clause.id, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return search(commands, null, 0);
}

/** The mutable list for a container inside `commands` (call on a clone). */
function containerList(commands: Command[], container: ContainerId): Command[] | null {
  if (container === null) return commands;
  const found = findNode(commands, container);
  if (!found) return null;
  if (found.isClause) return (found.node as CommandClause).body;
  const command = found.node as Command;
  if (!command.body) return null;
  return command.body;
}

/** True when `id` is `ancestorId` itself or nested anywhere inside it. */
export function isWithin(commands: readonly Command[], ancestorId: string, id: string): boolean {
  if (ancestorId === id) return true;
  const ancestor = findNode(commands, ancestorId);
  if (!ancestor) return false;
  const subtree = ancestor.isClause ? (ancestor.node as CommandClause).body : [ancestor.node as Command];
  return findNode(subtree, id) !== null;
}

export function insertCommand(commands: readonly Command[], command: Command, location: TreeLocation): Command[] {
  const next = cloneCommands(commands);
  const list = containerList(next, location.container);
  if (!list) throw new Error(`Container ${location.container} not found`);
  list.splice(Math.max(0, Math.min(location.index, list.length)), 0, command);
  return next;
}

export function removeCommand(commands: readonly Command[], id: string): Command[] {
  const next = cloneCommands(commands);
  const found = findNode(next, id);
  if (!found || found.isClause) return next;
  containerList(next, found.container)?.splice(found.index, 1);
  return next;
}

/**
 * Moves a command (with its subtree). `location.index` refers to the target list
 * as it looks *before* the move. Moving a block into itself is ignored.
 */
export function moveCommand(commands: readonly Command[], id: string, location: TreeLocation): Command[] {
  if (location.container !== null && isWithin(commands, id, location.container)) return cloneCommands(commands);
  const found = findNode(commands, id);
  if (!found || found.isClause) return cloneCommands(commands);

  let index = location.index;
  if (found.container === location.container && found.index < index) index--;
  const without = removeCommand(commands, id);
  return insertCommand(without, found.node as Command, { container: location.container, index });
}

/** Replaces the params of a command or clause. */
export function updateParams(commands: readonly Command[], id: string, params: CommandParams): Command[] {
  const next = cloneCommands(commands);
  const found = findNode(next, id);
  if (found) found.node.params = { ...params };
  return next;
}

/**
 * The selected commands that are not nested inside another selected command, in document order.
 * Clause ids are ignored (clauses move with their block).
 */
export function topLevelSelection(commands: readonly Command[], ids: Iterable<string>): Command[] {
  const selected = new Set(ids);
  const result: Command[] = [];
  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      if (selected.has(command.id)) {
        result.push(command); // its subtree comes along; do not descend
        continue;
      }
      if (command.body) visit(command.body);
      for (const clause of command.branches ?? []) visit(clause.body);
    }
  };
  visit(commands);
  return result;
}

/** Removes several commands (with their subtrees). */
export function removeCommands(commands: readonly Command[], ids: Iterable<string>): Command[] {
  const remove = new Set(ids);
  const prune = (list: readonly Command[]): Command[] =>
    list
      .filter((command) => !remove.has(command.id))
      .map((command) => ({
        ...command,
        params: { ...command.params },
        ...(command.body ? { body: prune(command.body) } : {}),
        ...(command.branches
          ? { branches: command.branches.map((clause) => ({ ...clause, params: { ...clause.params }, body: prune(clause.body) })) }
          : {}),
      }));
  return prune(commands);
}

/** Inserts several commands, in order, at one location. */
export function insertCommands(commands: readonly Command[], items: readonly Command[], location: TreeLocation): Command[] {
  const next = cloneCommands(commands);
  const list = containerList(next, location.container);
  if (!list) throw new Error(`Container ${location.container} not found`);
  list.splice(Math.max(0, Math.min(location.index, list.length)), 0, ...items);
  return next;
}

/**
 * Moves several commands (with subtrees) to one location, keeping their document order.
 * `location.index` refers to the target list before the move. Moving into one of the moved
 * blocks is ignored.
 */
export function moveCommands(commands: readonly Command[], ids: Iterable<string>, location: TreeLocation): Command[] {
  const moving = topLevelSelection(commands, ids);
  if (moving.length === 0) return cloneCommands(commands);
  if (location.container !== null && moving.some((command) => isWithin(commands, command.id, location.container!))) {
    return cloneCommands(commands);
  }
  const movingIds = new Set(moving.map((command) => command.id));
  const target = location.container === null ? commands : ((): readonly Command[] => {
    const found = findNode(commands, location.container);
    if (!found) return [];
    return found.isClause ? (found.node as CommandClause).body : ((found.node as Command).body ?? []);
  })();
  // Items being moved out from before the insertion point shift it left.
  const shift = target.slice(0, location.index).filter((command) => movingIds.has(command.id)).length;
  const without = removeCommands(commands, movingIds);
  return insertCommands(without, moving, { container: location.container, index: location.index - shift });
}

/** Deep copy of a command with fresh ids for it and everything inside it. */
export function cloneWithNewIds(command: Command, createId: () => string): Command {
  return withNewIds(command, createId);
}

function withNewIds(command: Command, createId: () => string): Command {
  return {
    ...command,
    id: createId(),
    params: { ...command.params },
    ...(command.body ? { body: command.body.map((child) => withNewIds(child, createId)) } : {}),
    ...(command.branches
      ? {
          branches: command.branches.map((clause) => ({
            ...clause,
            id: createId(),
            params: { ...clause.params },
            body: clause.body.map((child) => withNewIds(child, createId)),
          })),
        }
      : {}),
  };
}

/** Inserts a deep copy (with fresh ids) right after the original. Returns the copy's id. */
export function duplicateCommand(
  commands: readonly Command[],
  id: string,
  createId: () => string,
): { commands: Command[]; newId: string | null } {
  const found = findNode(commands, id);
  if (!found || found.isClause) return { commands: cloneCommands(commands), newId: null };
  const copy = withNewIds(found.node as Command, createId);
  return {
    commands: insertCommand(commands, copy, { container: found.container, index: found.index + 1 }),
    newId: copy.id,
  };
}

/** A new command with sensible defaults (first variant selected, required clauses present). */
export function createCommand(type: CommandName, createId: () => string): Command {
  const definition = COMMAND_DEFINITIONS[type];
  const params: CommandParams = {};
  const { discriminator } = definition;
  if (discriminator?.required) {
    const first = Object.keys(discriminator.variants)[0];
    if (first) params[discriminator.param] = first;
  }
  const command: Command = { id: createId(), type, params };
  if (definition.kind === 'block') {
    command.body = [];
    if (definition.clauses) {
      // Required clauses, plus the first of a "one of" group (a new try gets a catch).
      const first = definition.requiresOneClauseOf?.[0];
      command.branches = definition.clauses
        .filter((clause) => CLAUSE_DEFINITIONS[clause].required || clause === first)
        .map((clause) => ({ id: createId(), type: clause, params: {}, body: [] }));
    }
  }
  return command;
}

/**
 * Adds a clause to a block in its canonical position (e.g. `elseif` before `else`).
 * Non-repeatable clauses that already exist are not added again.
 */
export function addClause(
  commands: readonly Command[],
  blockId: string,
  type: ClauseName,
  createId: () => string,
): { commands: Command[]; newId: string | null } {
  const next = cloneCommands(commands);
  const found = findNode(next, blockId);
  const block = found && !found.isClause ? (found.node as Command) : null;
  const allowed = block ? COMMAND_DEFINITIONS[block.type].clauses : undefined;
  if (!block || !allowed?.includes(type)) return { commands: next, newId: null };

  const branches = (block.branches ??= []);
  if (!CLAUSE_DEFINITIONS[type].repeatable && branches.some((clause) => clause.type === type)) {
    return { commands: next, newId: null };
  }
  const order = allowed.indexOf(type);
  const insertAt = branches.findIndex((clause) => allowed.indexOf(clause.type) > order);
  const clause: CommandClause = { id: createId(), type, params: {}, body: [] };
  branches.splice(insertAt === -1 ? branches.length : insertAt, 0, clause);
  return { commands: next, newId: clause.id };
}

/**
 * Whether a clause may be removed: not a required one, and not the last of a group the block
 * needs one of (a try keeps its catch or its finally).
 */
export function canRemoveClause(commands: readonly Command[], clauseId: string): boolean {
  const found = findNode(commands, clauseId);
  if (!found?.isClause) return false;
  const type = (found.node as CommandClause).type;
  if (CLAUSE_DEFINITIONS[type].required) return false;
  const owner = findNode(commands, found.container as string)?.node as Command | undefined;
  const oneOf = owner ? COMMAND_DEFINITIONS[owner.type].requiresOneClauseOf : undefined;
  if (!oneOf?.includes(type)) return true;
  return (owner?.branches ?? []).some((clause) => clause.id !== clauseId && oneOf.includes(clause.type));
}

/** Removes an optional clause; its commands are discarded. See canRemoveClause for what stays. */
export function removeClause(commands: readonly Command[], clauseId: string): Command[] {
  const next = cloneCommands(commands);
  if (!canRemoveClause(next, clauseId)) return next;
  const found = findNode(next, clauseId)!;
  const owner = findNode(next, found.container as string)?.node as Command | undefined;
  owner?.branches?.splice(found.index, 1);
  return next;
}

/** Counts commands (not clauses) in the tree. */
export function countCommands(commands: readonly Command[]): number {
  return commands.reduce(
    (total, command) =>
      total +
      1 +
      countCommands(command.body ?? []) +
      (command.branches ?? []).reduce((sum, clause) => sum + countCommands(clause.body), 0),
    0,
  );
}
