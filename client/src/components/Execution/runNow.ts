import { topLevelSelection } from '@botream/shared';
import { t } from '@/i18n';
import { debugService } from '@/services/debugService';
import { useDebugStore } from '@/store/debugStore';
import { useEditorStore } from '@/store/editorStore';

export type RunNowOutcome = { ok: true; count: number } | { ok: false; message: string };

/** Whether "Run this block now" can be used: a debug run of this editor is stopped and blocks are selected. */
export function canRunSelectionNow(): boolean {
  const { session, paused } = useDebugStore.getState();
  return session !== null && paused !== null && useEditorStore.getState().selectedIds.length > 0;
}

/**
 * Runs the selected blocks, as the editor has them now (saved or not), in the stopped debug run:
 * with its variables, open browsers and windows. The run stays stopped where it was, so a block
 * can be changed and tried again until it works.
 */
export async function runSelectionNow(): Promise<RunNowOutcome> {
  const { session, paused } = useDebugStore.getState();
  if (!session || !paused) return { ok: false, message: t('Stop a debug run at a breakpoint first (Run to here: {shortcut})', { shortcut: 'Ctrl+F10' }) };
  const { commands, selectedIds } = useEditorStore.getState();
  const blocks = topLevelSelection(commands, selectedIds).filter((command) => !command.disabled);
  if (blocks.length === 0) return { ok: false, message: t('Select the blocks to run') };
  const reply = await debugService.send({ executionId: session.executionId, run: { commands: blocks } });
  return reply.ok ? { ok: true, count: blocks.length } : { ok: false, message: reply.message ?? t('The blocks did not run') };
}
