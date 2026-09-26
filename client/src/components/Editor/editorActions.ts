import { create } from 'zustand';
import {
  addClause,
  createCommand,
  duplicateCommand,
  findNode,
  insertCommand,
  moveCommand,
  removeClause,
  removeCommand,
  updateParams,
  type ClauseName,
  type Command,
  type CommandClause,
  type CommandName,
  type CommandParams,
  type TreeLocation,
} from '@task1/shared';
import { useEditorStore } from '@/store/editorStore';
import type { DropPosition } from './blockRows';

let idCounter = 0;
export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `blk-${Date.now().toString(36)}-${(idCounter++).toString(36)}`;
}

function containerItems(commands: readonly Command[], container: string | null): readonly Command[] {
  if (container === null) return commands;
  const owner = findNode(commands, container);
  if (!owner) return [];
  return owner.isClause ? (owner.node as CommandClause).body : ((owner.node as Command).body ?? []);
}

/** Where a newly added command goes: after the selected command, into a selected clause, or at the end. */
function insertionPoint(commands: readonly Command[], selectedId: string | null): TreeLocation {
  const found = selectedId ? findNode(commands, selectedId) : null;
  if (!found) return { container: null, index: commands.length };
  if (found.isClause) return { container: found.node.id, index: (found.node as CommandClause).body.length };
  return { container: found.container, index: found.index + 1 };
}

/** Tree edits used by the blocks editor, palette and properties panel. */
export const editorActions = {
  add(type: CommandName, location?: TreeLocation): void {
    const { commands, selectedId, setCommands } = useEditorStore.getState();
    const command = createCommand(type, newId);
    setCommands(insertCommand(commands, command, location ?? insertionPoint(commands, selectedId)), command.id);
  },

  /**
   * Adds a declaration (`set`/`input`/`output`) at the top of the task, after any leading
   * comments and existing declarations, and selects it.
   */
  addDeclaration(command: Command): void {
    const { commands, setCommands } = useEditorStore.getState();
    const leading = new Set(['comment', 'input', 'output', ...(command.type === 'set' ? ['set'] : [])]);
    let index = 0;
    while (index < commands.length && leading.has(commands[index]!.type)) index++;
    setCommands(insertCommand(commands, command, { container: null, index }), command.id);
  },

  move(id: string, location: TreeLocation): void {
    const { commands, setCommands } = useEditorStore.getState();
    setCommands(moveCommand(commands, id, location), id);
  },

  remove(id: string): void {
    const { commands, setCommands } = useEditorStore.getState();
    const found = findNode(commands, id);
    if (!found) return;
    if (found.isClause) {
      setCommands(removeClause(commands, id), found.container);
      return;
    }
    // Select the neighbour that takes its place (or the parent) so keyboard users can keep going.
    const next = removeCommand(commands, id);
    const siblings = containerItems(next, found.container);
    const neighbour = siblings[Math.min(found.index, siblings.length - 1)];
    setCommands(next, neighbour?.id ?? found.container);
  },

  duplicate(id: string): void {
    const { commands, setCommands } = useEditorStore.getState();
    const result = duplicateCommand(commands, id, newId);
    if (result.newId) setCommands(result.commands, result.newId);
  },

  addClause(blockId: string, type: ClauseName): void {
    const { commands, setCommands } = useEditorStore.getState();
    const result = addClause(commands, blockId, type, newId);
    if (result.newId) setCommands(result.commands, result.newId);
  },

  setParams(id: string, params: CommandParams): void {
    const { commands, setCommands } = useEditorStore.getState();
    setCommands(updateParams(commands, id, params));
  },
};

// ─── Drag state (transient UI state shared by palette and blocks editor) ───

export type DragSource = { source: 'palette'; type: CommandName } | { source: 'block'; id: string };

export interface DropTarget {
  rowId: string;
  position: DropPosition;
}

interface DragState {
  active: DragSource | null;
  target: DropTarget | null;
  setActive: (active: DragSource | null) => void;
  setTarget: (target: DropTarget | null) => void;
}

export const useDragStore = create<DragState>()((set) => ({
  active: null,
  target: null,
  setActive: (active) => set({ active, target: null }),
  setTarget: (target) => set({ target }),
}));
