import { create } from 'zustand';
import { parseDsl, serializeDsl, type Command, type CommandClause, type TaskDetailDto } from '@task1/shared';
import { ancestorsOf } from '@/components/Editor/blockRows';

export type EditorMode = 'blocks' | 'code';

/** One undo step: the tree and the selection that went with it. */
interface Snapshot {
  commands: Command[];
  selectedId: string | null;
  selectedIds: string[];
}

export interface SetCommandsOptions {
  /**
   * Edits with the same key in quick succession (typing in one field) form a single undo step.
   * Without a key every change is its own step.
   */
  coalesce?: string;
}

/** How many steps can be undone. */
const HISTORY_LIMIT = 200;
/** Same-key edits closer together than this merge into one undo step. */
const COALESCE_MS = 1000;

interface EditorState {
  taskId: number | null;
  /**
   * The task is shown, not edited: a public version, or a clone in the local workspace. Every
   * change to the commands is ignored (selection, folding and the view mode still work).
   */
  readOnly: boolean;
  /** Public version the editor content is based on: the one shown, or the one the local copy was pulled or cloned from. */
  baseVersionNumber: number | null;
  /** Canonical DSL of the last saved version, used for the dirty check. */
  savedText: string;
  /** JSON command tree — the source of truth. */
  commands: Command[];
  /** Code editor text. Equals `serializeDsl(commands)` unless the user is typing in the code tab. */
  code: string;
  /** The code text has syntax/structure errors, so `commands` holds the last valid state. */
  codeHasSyntaxErrors: boolean;
  /** Primary selection: drives the properties panel and is the anchor for Shift+click ranges. */
  selectedId: string | null;
  /** Every selected block (Ctrl/Shift+click). Always contains selectedId when it is set. */
  selectedIds: string[];
  mode: EditorMode;
  /** Undo stack (oldest first) and redo stack (next redo last). */
  past: Snapshot[];
  future: Snapshot[];
  /** Coalesce key and time of the last recorded change. */
  lastEdit: { key: string; at: number } | null;
  /** Block commands shown folded in the blocks editor (view state: not saved, not undoable). */
  collapsedIds: string[];
  toggleCollapsed: (id: string) => void;
  /** Unfolds these blocks (e.g. the ancestors of a block that gets selected). */
  expand: (ids: readonly string[]) => void;

  load: (task: TaskDetailDto, readOnly?: boolean) => void;
  markSaved: (task: TaskDetailDto) => void;
  /** Replace the tree (blocks editor, properties panel, version restore); optionally set the selection. Undoable. */
  setCommands: (commands: Command[], select?: string | null | string[], options?: SetCommandsOptions) => void;
  undo: () => void;
  redo: () => void;
  /** Update from the code editor. */
  setCode: (code: string) => void;
  select: (id: string | null) => void;
  /** Ctrl+click: add or remove one block from the selection. */
  toggleSelect: (id: string) => void;
  /** Selects several blocks; the last one becomes primary unless primary is given. */
  selectMany: (ids: string[], primary?: string) => void;
  setMode: (mode: EditorMode) => void;
}

/**
 * Reuses ids from the previous tree for nodes at the same position with the same type,
 * so re-parsing code keeps block selection and identity stable.
 */
function reconcileIds(previous: readonly Command[], next: Command[]): Command[] {
  return next.map((command, index) => {
    const old = previous[index];
    if (!old || old.type !== command.type) return command;
    return {
      ...command,
      id: old.id,
      ...(command.body ? { body: reconcileIds(old.body ?? [], command.body) } : {}),
      ...(command.branches ? { branches: reconcileClauses(old.branches ?? [], command.branches) } : {}),
    };
  });
}

function reconcileClauses(previous: readonly CommandClause[], next: CommandClause[]): CommandClause[] {
  return next.map((clause, index) => {
    const old = previous[index];
    if (!old || old.type !== clause.type) return clause;
    return { ...clause, id: old.id, body: reconcileIds(old.body, clause.body) };
  });
}

const baseVersionOf = (task: TaskDetailDto): number | null => (task.workspace === 'local' ? (task.local?.baseVersionNumber ?? null) : task.versionNumber);

export const useEditorStore = create<EditorState>()((set, get) => {
  /**
   * History entries for a change about to replace the current tree: the current state goes on
   * the undo stack (unless it continues the previous edit of the same key) and redo is cleared.
   */
  const record = (coalesce?: string): Pick<EditorState, 'past' | 'future' | 'lastEdit'> => {
    const { commands, selectedId, selectedIds, past, lastEdit } = get();
    const now = Date.now();
    const continues = coalesce !== undefined && lastEdit?.key === coalesce && now - lastEdit.at < COALESCE_MS;
    return {
      past: continues ? past : [...past, { commands, selectedId, selectedIds }].slice(-HISTORY_LIMIT),
      future: [],
      lastEdit: coalesce === undefined ? null : { key: coalesce, at: now },
    };
  };

  /** Moves one step between the stacks: the current state goes to `to`, the top of `from` becomes current. */
  const step = (direction: 'undo' | 'redo') => {
    const state = get();
    const from = direction === 'undo' ? state.past : state.future;
    const target = from.at(-1);
    if (!target) return;
    const current: Snapshot = { commands: state.commands, selectedId: state.selectedId, selectedIds: state.selectedIds };
    const rest = from.slice(0, -1);
    const to = [...(direction === 'undo' ? state.future : state.past), current];
    set({
      ...(direction === 'undo' ? { past: rest, future: to } : { future: rest, past: to }),
      lastEdit: null,
      commands: target.commands,
      code: serializeDsl(target.commands),
      codeHasSyntaxErrors: false,
      selectedId: target.selectedId,
      selectedIds: target.selectedIds,
    });
  };

  return {
    taskId: null,
    readOnly: false,
    baseVersionNumber: null,
    savedText: '',
    commands: [],
    code: '',
    codeHasSyntaxErrors: false,
    selectedId: null,
    selectedIds: [],
    mode: 'blocks',
    past: [],
    future: [],
    lastEdit: null,
    collapsedIds: [],

    toggleCollapsed: (id) => {
      const { collapsedIds, commands, selectedId } = get();
      if (collapsedIds.includes(id)) {
        set({ collapsedIds: collapsedIds.filter((collapsed) => collapsed !== id) });
        return;
      }
      // Folding away the selected block moves the selection to the folded block itself.
      const hidesSelection = selectedId !== null && ancestorsOf(commands, selectedId).includes(id);
      set({ collapsedIds: [...collapsedIds, id], ...(hidesSelection ? { selectedId: id, selectedIds: [id] } : {}) });
    },
    expand: (ids) => {
      const { collapsedIds } = get();
      if (ids.some((id) => collapsedIds.includes(id))) set({ collapsedIds: collapsedIds.filter((collapsed) => !ids.includes(collapsed)) });
    },

    load: (task, readOnly = false) => {
      const code = serializeDsl(task.commands);
      set({
        taskId: task.id,
        readOnly,
        baseVersionNumber: baseVersionOf(task),
        savedText: code,
        commands: task.commands,
        code,
        codeHasSyntaxErrors: false,
        selectedId: null,
        selectedIds: [],
        past: [],
        future: [],
        lastEdit: null,
        collapsedIds: [],
      });
    },

    markSaved: (task) => {
      set({ baseVersionNumber: baseVersionOf(task), savedText: serializeDsl(task.commands) });
    },

    setCommands: (commands, select, options) => {
      if (get().readOnly) return;
      const selection =
        select === undefined
          ? {}
          : Array.isArray(select)
            ? { selectedIds: select, selectedId: select.at(-1) ?? null }
            : { selectedIds: select ? [select] : [], selectedId: select };
      const history = commands === get().commands ? {} : record(options?.coalesce);
      set({ ...history, commands, code: serializeDsl(commands), codeHasSyntaxErrors: false, ...selection });
    },

    undo: () => !get().readOnly && step('undo'),
    redo: () => !get().readOnly && step('redo'),

    setCode: (code) => {
      if (get().readOnly) return;
      const parsed = parseDsl(code);
      if (parsed.diagnostics.length > 0) {
        set({ code, codeHasSyntaxErrors: true });
        return;
      }
      const { commands } = get();
      const next = reconcileIds(commands, parsed.commands);
      // Formatting-only edits (same canonical text) are not undo steps; typing is coalesced.
      const changed = serializeDsl(next) !== serializeDsl(commands);
      set({ ...(changed ? record('code') : {}), code, codeHasSyntaxErrors: false, commands: next });
    },

    select: (id) => set({ selectedId: id, selectedIds: id ? [id] : [] }),
    toggleSelect: (id) => {
      const { selectedIds } = get();
      if (selectedIds.includes(id)) {
        const remaining = selectedIds.filter((selected) => selected !== id);
        set({ selectedIds: remaining, selectedId: remaining.at(-1) ?? null });
      } else {
        set({ selectedIds: [...selectedIds, id], selectedId: id });
      }
    },
    selectMany: (ids, primary) => set({ selectedIds: ids, selectedId: primary ?? ids.at(-1) ?? null }),
    setMode: (mode) => set({ mode }),
  };
});

/** Undo/redo availability, for toolbar buttons. */
export const selectCanUndo = (state: EditorState): boolean => state.past.length > 0;
export const selectCanRedo = (state: EditorState): boolean => state.future.length > 0;

/** Unsaved changes exist (compared on canonical text, so formatting-only edits do not count). */
export function selectIsDirty(state: EditorState): boolean {
  return state.codeHasSyntaxErrors || serializeDsl(state.commands) !== state.savedText;
}
