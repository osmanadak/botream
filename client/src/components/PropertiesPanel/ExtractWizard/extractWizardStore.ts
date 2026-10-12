import { create } from 'zustand';
import { editorActions } from '@/components/Editor/editorActions';
import { useEditorStore } from '@/store/editorStore';

/**
 * Which `capture --action:extract` block the Extract data wizard is open for. The wizard itself
 * lives with the block's columns field in the properties panel; Ctrl+K, the palette and the
 * --dompath field open it through here.
 */
export const useExtractWizard = create<{ commandId: string | null; open: (commandId: string) => void; close: () => void }>()((set) => ({
  commandId: null,
  open: (commandId) => set({ commandId }),
  close: () => set({ commandId: null }),
}));

/** Adds an Extract data block after the selected one and opens the wizard for it. */
export function addExtractData(): void {
  editorActions.add('capture', undefined, { action: 'extract' });
  const added = useEditorStore.getState().selectedId;
  if (added) useExtractWizard.getState().open(added);
}
