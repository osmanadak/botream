import { findNode, type Command, type CommandClause, type ContainerId, type TreeLocation } from '@task1/shared';

/** One visual row of the blocks editor. */
export type BlockRow =
  | { kind: 'command'; id: string; command: Command; depth: number; container: ContainerId; index: number }
  | { kind: 'clause'; id: string; clause: CommandClause; ownerId: string; depth: number; previousBody: ContainerId }
  | { kind: 'end'; id: string; block: Command; depth: number; container: ContainerId; index: number; lastBody: ContainerId }
  | { kind: 'empty'; id: string; container: ContainerId; depth: number };

export type DropPosition = 'before' | 'after';

/** Flattens the tree into rows; block bodies are followed by clause headers and an end row. */
export function buildRows(commands: readonly Command[]): BlockRow[] {
  const rows: BlockRow[] = [];

  const visit = (list: readonly Command[], container: ContainerId, depth: number): void => {
    if (list.length === 0 && container !== null) {
      rows.push({ kind: 'empty', id: `empty:${container}`, container, depth });
    }
    list.forEach((command, index) => {
      rows.push({ kind: 'command', id: command.id, command, depth, container, index });
      if (!command.body) return;

      visit(command.body, command.id, depth + 1);
      let lastBody: ContainerId = command.id;
      for (const clause of command.branches ?? []) {
        rows.push({ kind: 'clause', id: clause.id, clause, ownerId: command.id, depth, previousBody: lastBody });
        visit(clause.body, clause.id, depth + 1);
        lastBody = clause.id;
      }
      rows.push({ kind: 'end', id: `end:${command.id}`, block: command, depth, container, index, lastBody });
    });
  };

  visit(commands, null, 0);
  return rows;
}

/** Number of items in a container (root, block body or clause body). */
function containerLength(commands: readonly Command[], container: ContainerId): number {
  if (container === null) return commands.length;
  const found = findNode(commands, container);
  if (!found) return 0;
  return found.isClause ? (found.node as CommandClause).body.length : ((found.node as Command).body?.length ?? 0);
}

/**
 * Where a block dropped before/after a row ends up in the tree.
 * Dropping *after* a block header or clause header puts it first inside that body;
 * dropping *before* a clause or end row appends it to the body above.
 */
export function resolveDrop(commands: readonly Command[], row: BlockRow, position: DropPosition): TreeLocation {
  const append = (container: ContainerId): TreeLocation => ({ container, index: containerLength(commands, container) });

  switch (row.kind) {
    case 'command':
      if (position === 'before') return { container: row.container, index: row.index };
      return row.command.body ? { container: row.command.id, index: 0 } : { container: row.container, index: row.index + 1 };
    case 'clause':
      return position === 'before' ? append(row.previousBody) : { container: row.clause.id, index: 0 };
    case 'end':
      return position === 'before' ? append(row.lastBody) : { container: row.container, index: row.index + 1 };
    case 'empty':
      return { container: row.container, index: 0 };
  }
}

/** Indentation of the drop indicator for a given row/position. */
export function dropDepth(row: BlockRow, position: DropPosition): number {
  if (row.kind === 'empty') return row.depth;
  if (position === 'after' && (row.kind === 'clause' || (row.kind === 'command' && row.command.body))) return row.depth + 1;
  if (position === 'before' && (row.kind === 'clause' || row.kind === 'end')) return row.depth + 1;
  return row.depth;
}
