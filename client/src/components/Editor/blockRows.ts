import { COMMAND_DEFINITIONS, findNode, type Command, type CommandClause, type ContainerId, type TreeLocation } from '@botream/shared';

/**
 * One visual row of the blocks editor. `inactive` rows do not run: the command is disabled, or
 * it sits inside a disabled block.
 */
export type BlockRow = { inactive: boolean; /** Line in the canonical DSL text (what logs and the debugger report). */ line: number } & (
  | {
      kind: 'command';
      id: string;
      command: Command;
      depth: number;
      container: ContainerId;
      index: number;
      /** A block shown folded: its body, clauses and end row are not in the list. */
      collapsed: boolean;
      /** Commands inside a folded block (all levels), for the "N hidden" hint. */
      hiddenCount: number;
    }
  | { kind: 'clause'; id: string; clause: CommandClause; ownerId: string; depth: number; previousBody: ContainerId }
  | { kind: 'end'; id: string; block: Command; depth: number; container: ContainerId; index: number; lastBody: ContainerId }
  | { kind: 'empty'; id: string; container: ContainerId; depth: number }
);

export type DropPosition = 'before' | 'after';

/** Ids of the blocks that contain `id`, outermost first (empty for a top-level command). */
export function ancestorsOf(commands: readonly Command[], id: string): string[] {
  for (const command of commands) {
    if (command.id === id) return [];
    const inClause = (command.branches ?? []).some((clause) => clause.id === id);
    if (inClause) return [command.id];
    for (const body of [command.body ?? [], ...(command.branches ?? []).map((clause) => clause.body)]) {
      const path = ancestorsOf(body, id);
      if (path.length > 0 || body.some((child) => child.id === id)) return [command.id, ...path];
    }
  }
  return [];
}

/** Ids of every command and clause inside a block, at all levels. */
export function descendantIds(command: Command): string[] {
  const children = [...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)];
  return [...(command.branches ?? []).map((clause) => clause.id), ...children.flatMap((child) => [child.id, ...descendantIds(child)])];
}

/** Every command inside a block, at all levels (clause bodies included). */
export function countNested(command: Command): number {
  const children = [...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)];
  return children.reduce((total, child) => total + 1 + countNested(child), 0);
}

/**
 * The line each command, clause and block end (`end:<id>`) has in the canonical DSL text: the
 * order the serializer writes them in (a block, its body, its clauses with their bodies, its end
 * line), one line each. Folded blocks still count their hidden lines.
 */
export function canonicalLines(commands: readonly Command[]): Map<string, number> {
  const lines = new Map<string, number>();
  let line = 0;
  const visit = (list: readonly Command[]): void => {
    for (const command of list) {
      lines.set(command.id, ++line);
      if (!command.body) continue;
      visit(command.body);
      for (const clause of command.branches ?? []) {
        lines.set(clause.id, ++line);
        visit(clause.body);
      }
      lines.set(`end:${command.id}`, ++line);
    }
  };
  visit(commands);
  return lines;
}

/**
 * Flattens the tree into rows; block bodies are followed by clause headers and an end row.
 * Blocks in `collapsed` are shown as their header row only.
 */
export function buildRows(commands: readonly Command[], collapsed: ReadonlySet<string> = new Set()): BlockRow[] {
  const rows: BlockRow[] = [];
  const lines = canonicalLines(commands);
  const lineOf = (id: string) => lines.get(id) ?? 0;

  const visit = (list: readonly Command[], container: ContainerId, depth: number, insideDisabled: boolean): void => {
    if (list.length === 0 && container !== null) {
      // An empty body has no line of its own: it sits where its first command would go.
      rows.push({ kind: 'empty', id: `empty:${container}`, container, depth, inactive: insideDisabled, line: lineOf(container) + 1 });
    }
    list.forEach((command, index) => {
      const inactive = insideDisabled || command.disabled === true;
      const folded = command.body !== undefined && collapsed.has(command.id);
      rows.push({
        kind: 'command',
        id: command.id,
        command,
        depth,
        container,
        index,
        inactive,
        collapsed: folded,
        hiddenCount: folded ? countNested(command) : 0,
        line: lineOf(command.id),
      });
      if (!command.body || folded) return;

      // A switch keeps its commands in its sections: its own body gets no drop row (only commands left there by hand are shown).
      if (!COMMAND_DEFINITIONS[command.type].sectionsOnly || command.body.length > 0) visit(command.body, command.id, depth + 1, inactive);
      let lastBody: ContainerId = command.id;
      for (const clause of command.branches ?? []) {
        rows.push({ kind: 'clause', id: clause.id, clause, ownerId: command.id, depth, previousBody: lastBody, inactive, line: lineOf(clause.id) });
        visit(clause.body, clause.id, depth + 1, inactive);
        lastBody = clause.id;
      }
      rows.push({ kind: 'end', id: `end:${command.id}`, block: command, depth, container, index, lastBody, inactive, line: lineOf(`end:${command.id}`) });
    });
  };

  visit(commands, null, 0, false);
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
      // After an open block header goes inside it (a switch: into its first section); after a folded one, below the whole block.
      if (row.command.body && !row.collapsed && COMMAND_DEFINITIONS[row.command.type].sectionsOnly) {
        const first = row.command.branches?.[0];
        return first ? { container: first.id, index: 0 } : { container: row.container, index: row.index + 1 };
      }
      return row.command.body && !row.collapsed ? { container: row.command.id, index: 0 } : { container: row.container, index: row.index + 1 };
    case 'clause': {
      if (position === 'after') return { container: row.clause.id, index: 0 };
      // Before the first case of a switch: into that case (the switch's own body holds no commands).
      const owner = row.previousBody === row.ownerId ? findNode(commands, row.ownerId) : null;
      if (owner && !owner.isClause && COMMAND_DEFINITIONS[(owner.node as Command).type].sectionsOnly) {
        return { container: row.clause.id, index: 0 };
      }
      return append(row.previousBody);
    }
    case 'end':
      return position === 'before' ? append(row.lastBody) : { container: row.container, index: row.index + 1 };
    case 'empty':
      return { container: row.container, index: 0 };
  }
}

/** Indentation of the drop indicator for a given row/position. */
export function dropDepth(row: BlockRow, position: DropPosition): number {
  if (row.kind === 'empty') return row.depth;
  if (position === 'after' && (row.kind === 'clause' || (row.kind === 'command' && row.command.body && !row.collapsed))) return row.depth + 1;
  if (position === 'before' && (row.kind === 'clause' || row.kind === 'end')) return row.depth + 1;
  return row.depth;
}
