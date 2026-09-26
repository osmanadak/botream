import { create } from 'zustand';
import { parseDsl, serializeDsl, type Command, type CommandClause, type TaskDetailDto } from '@task1/shared';

export type EditorMode = 'blocks' | 'code';

interface EditorState {
  taskId: number | null;
  /** Version the editor started from (for optimistic concurrency on save). */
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

  load: (task: TaskDetailDto) => void;
  markSaved: (task: TaskDetailDto) => void;
  /** Replace the tree (blocks editor, properties panel, version restore); optionally set the selection. */
  setCommands: (commands: Command[], select?: string | null | string[]) => void;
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

export const useEditorStore = create<EditorState>()((set, get) => ({
  taskId: null,
  baseVersionNumber: null,
  savedText: '',
  commands: [],
  code: '',
  codeHasSyntaxErrors: false,
  selectedId: null,
  selectedIds: [],
  mode: 'blocks',

  load: (task) => {
    const code = serializeDsl(task.commands);
    set({
      taskId: task.id,
      baseVersionNumber: task.versionNumber,
      savedText: code,
      commands: task.commands,
      code,
      codeHasSyntaxErrors: false,
      selectedId: null,
      selectedIds: [],
    });
  },

  markSaved: (task) => {
    set({ baseVersionNumber: task.versionNumber, savedText: serializeDsl(task.commands) });
  },

  setCommands: (commands, select) => {
    const selection =
      select === undefined
        ? {}
        : Array.isArray(select)
          ? { selectedIds: select, selectedId: select.at(-1) ?? null }
          : { selectedIds: select ? [select] : [], selectedId: select };
    set({ commands, code: serializeDsl(commands), codeHasSyntaxErrors: false, ...selection });
  },

  setCode: (code) => {
    const parsed = parseDsl(code);
    if (parsed.diagnostics.length > 0) {
      set({ code, codeHasSyntaxErrors: true });
      return;
    }
    set({ code, codeHasSyntaxErrors: false, commands: reconcileIds(get().commands, parsed.commands) });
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
}));

/** Unsaved changes exist (compared on canonical text, so formatting-only edits do not count). */
export function selectIsDirty(state: EditorState): boolean {
  return state.codeHasSyntaxErrors || serializeDsl(state.commands) !== state.savedText;
}
