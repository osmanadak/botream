import { create } from 'zustand';
import {
  addClause,
  CLAUSE_DEFINITIONS,
  COMMAND_DEFINITIONS,
  cloneCommands,
  cloneWithNewIds,
  collectVariables,
  createCommand,
  duplicateCommand,
  findNode,
  insertCommand,
  insertCommands,
  moveCommand,
  moveCommands,
  parseDsl,
  recordingToCommands,
  removeClause,
  removeCommand,
  removeCommands,
  renameVariable,
  serializeDsl,
  topLevelSelection,
  updateParams,
  type ClauseName,
  type Command,
  type CommandClause,
  type CommandName,
  type CommandParams,
  type RecordedStep,
  type RecordedWindow,
  type TreeLocation,
} from '@botream/shared';
import { t } from '@/i18n';
import { useDebugStore } from '@/store/debugStore';
import { useEditorStore } from '@/store/editorStore';
import { ancestorsOf, buildRows, type DropPosition } from './blockRows';

/** The block each section belongs to. */
export const CLAUSE_OWNERS: Record<ClauseName, 'if' | 'try' | 'switch'> = {
  elseif: 'if',
  else: 'if',
  catch: 'try',
  finally: 'try',
  case: 'switch',
  default: 'switch',
};
/** Why a section cannot be added: no block of its kind around the selection, or the block already has it. */
const CLAUSE_PROBLEMS: Record<ClauseName, { noBlock: string; alreadyThere: string }> = {
  elseif: { noBlock: t('Select an If block first: an else if is added to it'), alreadyThere: '' },
  else: { noBlock: t('Select an If block first: an else is added to it'), alreadyThere: t('This if block already has an else') },
  catch: { noBlock: t('Select a Try block first: a catch is added to it'), alreadyThere: t('This try block already has a catch') },
  finally: { noBlock: t('Select a Try block first: a finally is added to it'), alreadyThere: t('This try block already has a finally') },
  case: { noBlock: t('Select a Switch block first: a case is added to it'), alreadyThere: '' },
  default: { noBlock: t('Select a Switch block first: a default is added to it'), alreadyThere: t('This switch block already has a default') },
};

/** The sections a block offers to add (if: else if, else; try: catch, finally; switch: case, default). */
export function blockSections(type: CommandName): readonly ClauseName[] {
  return COMMAND_DEFINITIONS[type].clauses ?? [];
}

/** Whether a section can be added now: repeatable ones (else if, case) always, the others once. */
export function canAddSection(block: Command, clause: ClauseName): boolean {
  return CLAUSE_DEFINITIONS[clause].repeatable || !block.branches?.some((branch) => branch.type === clause);
}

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

/** Inserts a declaration (`set`/`input`/`output`) after the task's leading comments and declarations. */
export function insertDeclaration(commands: Command[], command: Command): Command[] {
  const leading = new Set(['comment', 'input', 'output', ...(command.type === 'set' ? ['set'] : [])]);
  let index = 0;
  while (index < commands.length && leading.has(commands[index]!.type)) index++;
  return insertCommand(commands, command, { container: null, index });
}

/** Top-level selected commands (document order) — what bulk operations act on. */
function selectedCommands(): Command[] {
  const { commands, selectedIds } = useEditorStore.getState();
  return topLevelSelection(commands, selectedIds);
}

/** Where pasted/duplicated blocks go: right after the last selected block, else like a palette add. */
function afterSelection(commands: readonly Command[]): TreeLocation {
  const last = selectedCommands().at(-1);
  const found = last ? findNode(commands, last.id) : null;
  if (found && !found.isClause) return { container: found.container, index: found.index + 1 };
  return insertionPoint(commands, useEditorStore.getState().selectedId);
}

/** Tree edits used by the blocks editor, palette and properties panel. */
export const editorActions = {
  /** Shift+click: select every block between the anchor (primary selection) and `id`, in visual order. */
  selectRange(id: string): void {
    const { commands, selectedId, selectMany, select } = useEditorStore.getState();
    const order = buildRows(commands)
      .filter((row) => row.kind === 'command')
      .map((row) => row.id);
    const from = selectedId ? order.indexOf(selectedId) : -1;
    const to = order.indexOf(id);
    if (from === -1 || to === -1) return select(id);
    const [start, end] = from <= to ? [from, to] : [to, from];
    selectMany(order.slice(start, end + 1), selectedId!);
  },

  selectAll(): void {
    const { commands, selectMany } = useEditorStore.getState();
    const ids = buildRows(commands)
      .filter((row) => row.kind === 'command')
      .map((row) => row.id);
    if (ids.length > 0) selectMany(ids, ids[0]);
  },

  /** Deletes every selected block (a lone selected clause is removed as a clause). */
  removeSelection(): void {
    const { commands, selectedId, setCommands } = useEditorStore.getState();
    const targets = selectedCommands();
    if (targets.length === 0) {
      if (selectedId) editorActions.remove(selectedId);
      return;
    }
    if (targets.length === 1) return editorActions.remove(targets[0]!.id);
    const first = findNode(commands, targets[0]!.id)!;
    const next = removeCommands(commands, targets.map((command) => command.id));
    const siblings = containerItems(next, first.container);
    setCommands(next, siblings[Math.min(first.index, siblings.length - 1)]?.id ?? first.container);
  },

  /**
   * Ctrl+/: disables the selected commands, or enables them again when all of them are already
   * disabled. Clauses (else, catch) cannot be disabled on their own.
   */
  /** F9: adds a breakpoint on every selected block, or removes them when all have one. Clauses have none. */
  toggleBreakpointSelection(): void {
    const { commands, selectedIds, taskId } = useEditorStore.getState();
    if (taskId === null) return;
    const ids = selectedIds.filter((id) => {
      const found = findNode(commands, id);
      return found !== null && !found.isClause;
    });
    if (ids.length > 0) useDebugStore.getState().toggleBreakpoints(taskId, ids);
  },

  toggleDisabledSelection(): void {
    const { commands, selectedIds, setCommands } = useEditorStore.getState();
    const next = cloneCommands(commands);
    const targets = selectedIds
      .map((id) => findNode(next, id))
      .filter((found) => found !== null && !found.isClause)
      .map((found) => found!.node as Command);
    if (targets.length === 0) return;
    const disable = targets.some((command) => !command.disabled);
    for (const command of targets) {
      if (disable) command.disabled = true;
      else delete command.disabled;
    }
    setCommands(next);
  },

  /** Copies the selection as a group right after the last selected block and selects the copies. */
  duplicateSelection(): void {
    const { commands, setCommands } = useEditorStore.getState();
    const copies = selectedCommands().map((command) => cloneWithNewIds(command, newId));
    if (copies.length === 0) return;
    setCommands(insertCommands(commands, copies, afterSelection(commands)), copies.map((copy) => copy.id));
  },

  /** DSL text of the selection, for the clipboard (null when nothing is selected). */
  selectionText(): string | null {
    const selection = selectedCommands();
    return selection.length > 0 ? serializeDsl(selection) : null;
  },

  /**
   * Inserts the commands of a recording after the selection: `browser --action:open` into a page
   * variable that no other variable uses, `window --action:attach` for desktop windows the task
   * has no variable for yet, then the recorded steps. Returns how many were added.
   */
  insertRecording(
    steps: readonly RecordedStep[],
    existingWindowVariable?: (window: RecordedWindow) => string | undefined,
    /** The page the selected command works on: the browser steps use it instead of opening a new one. */
    selectedBrowser?: string,
  ): number {
    return editorActions.insertAfterSelection(editorActions.recordedCommands(steps, existingWindowVariable, selectedBrowser));
  },

  /** The commands a recording becomes in this task (see insertRecording), without inserting them. */
  recordedCommands(
    steps: readonly RecordedStep[],
    existingWindowVariable?: (window: RecordedWindow) => string | undefined,
    selectedBrowser?: string,
  ): Command[] {
    const { commands } = useEditorStore.getState();
    const taken = new Set(collectVariables(commands).map((variable) => variable.name.toLowerCase()));
    let browserVariable = selectedBrowser ?? 'page';
    if (!selectedBrowser) for (let n = 2; taken.has(browserVariable); n++) browserVariable = `page${n}`;
    const recorded = recordingToCommands(steps, {
      browserVariable,
      pageExists: selectedBrowser !== undefined,
      createId: newId,
      isTaken: (name) => taken.has(name.toLowerCase()),
      ...(existingWindowVariable ? { existingWindowVariable } : {}),
    });
    return recorded;
  },

  /** Inserts commands after the selection in one undo step and selects them. Returns how many. */
  insertAfterSelection(added: Command[]): number {
    if (added.length === 0) return 0;
    const { commands, setCommands } = useEditorStore.getState();
    setCommands(insertCommands(commands, added, afterSelection(commands)), added.map((command) => command.id));
    return added.length;
  },

  /**
   * Inserts refined DSL (a recording improved by AI) after the selection, with its input/output
   * declarations moved to the top where they must be. Null when the text is not valid DSL.
   */
  insertRefinedCode(code: string): number | null {
    const parsed = parseDsl(code, { createId: newId });
    if (parsed.commands.length === 0 || parsed.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) return null;
    const { commands, setCommands } = useEditorStore.getState();
    let next = commands;
    for (const command of parsed.commands.filter((command) => command.type === 'input' || command.type === 'output')) next = insertDeclaration(next, command);
    const rest = parsed.commands.filter((command) => command.type !== 'input' && command.type !== 'output');
    next = insertCommands(next, rest, afterSelection(next));
    setCommands(next, parsed.commands.map((command) => command.id));
    return parsed.commands.length;
  },

  /** Inserts DSL text (from the clipboard) after the selection. Returns false if it is not valid DSL. */
  pasteText(text: string): boolean {
    const parsed = parseDsl(text, { createId: newId });
    if (parsed.commands.length === 0 || parsed.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) return false;
    const { commands, setCommands } = useEditorStore.getState();
    setCommands(insertCommands(commands, parsed.commands, afterSelection(commands)), parsed.commands.map((command) => command.id));
    return true;
  },

  /** Moves all selected blocks (drag of a multi-selection). */
  moveSelection(location: TreeLocation): void {
    const { commands, selectedIds, setCommands } = useEditorStore.getState();
    setCommands(moveCommands(commands, selectedIds, location), selectedIds);
  },

  add(type: CommandName, location?: TreeLocation, params?: CommandParams): void {
    const { commands, selectedId, setCommands, select } = useEditorStore.getState();
    if (type === 'onerror') {
      // One task error handler, on the main level at the end of the task (where it is dropped does not matter).
      const existing = commands.find((command) => command.type === 'onerror');
      if (existing) return select(existing.id);
      const handler: Command = { ...createCommand('onerror', newId), params: { error: 'error', ...params } };
      setCommands(insertCommand(commands, handler, { container: null, index: commands.length }), handler.id);
      return;
    }
    const created = createCommand(type, newId);
    const command = params ? { ...created, params: { ...created.params, ...params } } : created;
    setCommands(insertCommand(commands, command, location ?? insertionPoint(commands, selectedId)), command.id);
  },

  /**
   * Adds a declaration (`set`/`input`/`output`) at the top of the task, after any leading
   * comments and existing declarations, and selects it (or keeps the selection, e.g. when a
   * field of the selected command creates the variable it then refers to).
   */
  addDeclaration(command: Command, { select = true }: { select?: boolean } = {}): void {
    const { commands, setCommands } = useEditorStore.getState();
    setCommands(insertDeclaration(commands, command), select ? command.id : undefined);
  },

  /**
   * Puts generated DSL into the task in one undo step. `replace` swaps the whole task; `append`
   * adds the commands at the end, with new input/output declarations moved to the top where
   * they must be. Returns the number of commands added, or null when the text is not valid DSL.
   */
  insertGeneratedCode(code: string, mode: 'append' | 'replace'): number | null {
    const parsed = parseDsl(code, { createId: newId });
    if (parsed.commands.length === 0 || parsed.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) return null;
    const { commands, setCommands } = useEditorStore.getState();
    if (mode === 'replace') {
      setCommands(parsed.commands, parsed.commands.map((command) => command.id));
      return parsed.commands.length;
    }
    let next = commands;
    for (const command of parsed.commands.filter((command) => command.type === 'input' || command.type === 'output')) {
      next = insertDeclaration(next, command);
    }
    const rest = parsed.commands.filter((command) => command.type !== 'input' && command.type !== 'output');
    next = insertCommands(next, rest, { container: null, index: next.length });
    setCommands(next, parsed.commands.map((command) => command.id));
    return parsed.commands.length;
  },

  /**
   * Edits a variable in one step: renames it everywhere it is declared or referenced and, when
   * given, replaces the params of its declaration (type, initial value, …).
   */
  editVariable(oldName: string, newName: string, declaration?: { id: string; params: CommandParams }): void {
    const { commands, setCommands } = useEditorStore.getState();
    let next = oldName === newName ? commands : renameVariable(commands, oldName, newName);
    if (declaration) next = updateParams(next, declaration.id, declaration.params);
    setCommands(next);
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

  /**
   * Adds an else if / else (catch / finally) section to the if (try) block at `nodeId` or the
   * nearest one around it — the palette's section items. Returns why it could not, or null.
   */
  addClauseNear(nodeId: string | null, type: ClauseName): string | null {
    const { commands } = useEditorStore.getState();
    const owner = CLAUSE_OWNERS[type];
    const problems = CLAUSE_PROBLEMS[type];
    const chain = nodeId ? [...ancestorsOf(commands, nodeId), nodeId] : [];
    const blockId = chain.reverse().find((id) => {
      const found = findNode(commands, id);
      return found !== null && !found.isClause && (found.node as Command).type === owner;
    });
    if (!blockId) return problems.noBlock;
    const block = findNode(commands, blockId)!.node as Command;
    if (!CLAUSE_DEFINITIONS[type].repeatable && block.branches?.some((clause) => clause.type === type)) return problems.alreadyThere;
    editorActions.addClause(blockId, type);
    return null;
  },

  setParams(id: string, params: CommandParams): void {
    const { commands, setCommands } = useEditorStore.getState();
    // Typing in a field of one block is one undo step.
    setCommands(updateParams(commands, id, params), undefined, { coalesce: `params:${id}` });
  },
};

// ─── Drag state (transient UI state shared by palette and blocks editor) ───

export type DragSource =
  | { source: 'palette'; type: CommandName }
  /** else if / else / catch / finally from the palette: added to the block they are dropped on. */
  | { source: 'clause'; clause: ClauseName }
  | { source: 'block'; id: string };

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
