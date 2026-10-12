import { create } from 'zustand';

/** Editor dialogs that more than one place opens: the toolbar, the empty task, the New task dialog. */
export type EditorDialog = 'ai' | 'templates';

interface EditorDialogsState {
  open: EditorDialog | null;
  show: (dialog: EditorDialog) => void;
  close: () => void;
}

export const useEditorDialogsStore = create<EditorDialogsState>()((set) => ({
  open: null,
  show: (dialog) => set({ open: dialog }),
  close: () => set({ open: null }),
}));
