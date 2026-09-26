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
  selectedId: string | null;
  mode: EditorMode;

  load: (task: TaskDetailDto) => void;
  markSaved: (task: TaskDetailDto) => void;
  /** Replace the tree (blocks editor, properties panel, version restore). */
  setCommands: (commands: Command[], selectId?: string | null) => void;
  /** Update from the code editor. */
  setCode: (code: string) => void;
  select: (id: string | null) => void;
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
    });
  },

  markSaved: (task) => {
    set({ baseVersionNumber: task.versionNumber, savedText: serializeDsl(task.commands) });
  },

  setCommands: (commands, selectId) => {
    set({
      commands,
      code: serializeDsl(commands),
      codeHasSyntaxErrors: false,
      ...(selectId !== undefined ? { selectedId: selectId } : {}),
    });
  },

  setCode: (code) => {
    const parsed = parseDsl(code);
    if (parsed.diagnostics.length > 0) {
      set({ code, codeHasSyntaxErrors: true });
      return;
    }
    set({ code, codeHasSyntaxErrors: false, commands: reconcileIds(get().commands, parsed.commands) });
  },

  select: (id) => set({ selectedId: id }),
  setMode: (mode) => set({ mode }),
}));

/** Unsaved changes exist (compared on canonical text, so formatting-only edits do not count). */
export function selectIsDirty(state: EditorState): boolean {
  return state.codeHasSyntaxErrors || serializeDsl(state.commands) !== state.savedText;
}
