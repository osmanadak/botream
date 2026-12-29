import { useEffect, useMemo, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Alert, App, Button } from 'antd';
import { AimOutlined, AppstoreAddOutlined, AppstoreOutlined, BugOutlined, DragOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { validateCommands, type DslDiagnostic } from '@botream/shared';
import { t } from '@/i18n';
import { useCommandSelectorHealth } from '@/hooks/useSelectorHealth';
import { useEditorDialogsStore } from '@/store/editorDialogsStore';
import { useEditorStore } from '@/store/editorStore';
import { useRunRequestStore } from '@/store/runRequestStore';
import { palette } from '@/theme/themeConfig';
import { ancestorsOf, buildRows, descendantIds } from './blockRows';
import { CommandBlock, LINE_GUTTER, type SelectModifiers } from './CommandBlock';
import { editorActions, useDragStore } from './editorActions';

export const ROOT_END_DROP_ID = 'root-end';

const NO_DIAGNOSTICS: readonly DslDiagnostic[] = [];

/** First-use tips under an empty task. */
const EMPTY_TIPS = [
  { key: 'palette', icon: <DragOutlined />, text: t('Drag commands from the palette on the left, or press Ctrl+K and type what you need.') },
  { key: 'capture', icon: <AimOutlined />, text: t('Web and desktop elements: select the block and click Capture in its properties, then click the element.') },
  { key: 'debug', icon: <BugOutlined />, text: t('Debug runs the task step by step: F9 sets a breakpoint on the selected block.') },
];

/** Drop zone after the last root command (also the empty-state target). */
function RootEndZone({ empty }: { empty: boolean }) {
  const { setNodeRef } = useDroppable({ id: ROOT_END_DROP_ID });
  const readOnly = useEditorStore((state) => state.readOnly);
  const isTarget = useDragStore((state) => state.target?.rowId === ROOT_END_DROP_ID);
  const isDragging = useDragStore((state) => state.active !== null);

  if (empty) {
    const showDialog = useEditorDialogsStore.getState().show;
    return (
      <div
        ref={setNodeRef}
        className="mx-3.5 mt-2 flex flex-col items-center justify-center rounded-xl px-6 py-12 text-center"
        style={{
          border: `1.5px dashed ${isTarget ? palette.primary : '#d0d5dd'}`,
          background: isTarget ? palette.primarySoft : palette.surface,
        }}
      >
        <AppstoreAddOutlined style={{ fontSize: 28, color: palette.primary }} />
        <div style={{ marginTop: 12, fontWeight: 600, color: palette.textStrong }}>{t('Start building your task')}</div>
        <div style={{ marginTop: 4, color: palette.textMuted, maxWidth: 400 }}>
          {readOnly
            ? t('This task has no commands yet.')
            : t('Drag a command from the left panel, or click one to add it here. Or start from a ready-made task:')}
        </div>
        {!readOnly && (
          <>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Button type="primary" icon={<AppstoreOutlined />} onClick={() => showDialog('templates')}>
                {t('Start from a template')}
              </Button>
              <Button icon={<ThunderboltOutlined />} onClick={() => showDialog('ai')}>
                {t('Generate with AI')}
              </Button>
              <Button type="text" onClick={() => editorActions.add('comment')}>
                {t('Add a comment')}
              </Button>
            </div>
            <ul className="m-0 mt-6 flex max-w-[440px] list-none flex-col gap-2 p-0 text-left" style={{ color: palette.textMuted, fontSize: 13 }}>
              {EMPTY_TIPS.map(({ key, icon, text }) => (
                <li key={key} className="flex items-start gap-2">
                  <span style={{ color: palette.primary, marginTop: 1 }}>{icon}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  return (
    <div ref={setNodeRef} className="mx-3.5 rounded-lg" style={{ height: isDragging ? 48 : 24, transition: 'height 120ms' }}>
      {isTarget && <div className="h-0.5 rounded" style={{ background: palette.primary }} />}
    </div>
  );
}


export function BlocksEditor() {
  const { message } = App.useApp();
  const commands = useEditorStore((state) => state.commands);
  const selectedIds = useEditorStore((state) => state.selectedIds);
  const codeHasSyntaxErrors = useEditorStore((state) => state.codeHasSyntaxErrors);
  const select = useEditorStore((state) => state.select);
  const toggleSelect = useEditorStore((state) => state.toggleSelect);
  const setMode = useEditorStore((state) => state.setMode);
  const scrollRef = useRef<HTMLDivElement>(null);
  const collapsedIds = useEditorStore((state) => state.collapsedIds);
  const selectedId = useEditorStore((state) => state.selectedId);

  const rows = useMemo(() => buildRows(commands, new Set(collapsedIds)), [commands, collapsedIds]);

  // A block selected from elsewhere (problems list, variables, a paste) must be visible.
  useEffect(() => {
    if (selectedId) useEditorStore.getState().expand(ancestorsOf(commands, selectedId));
  }, [selectedId, commands]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const diagnosticsById = useMemo(() => {
    const map = new Map<string, DslDiagnostic[]>();
    for (const diagnostic of validateCommands(commands)) {
      if (!diagnostic.commandId) continue;
      map.set(diagnostic.commandId, [...(map.get(diagnostic.commandId) ?? []), diagnostic]);
    }
    return map;
  }, [commands]);
  const workspace = useEditorStore((state) => state.workspace);
  const selectorHealth = useCommandSelectorHealth(commands, workspace);

  /** Click = select, Ctrl/Cmd+click = add/remove, Shift+click = range from the last clicked block. */
  const handleSelect = (id: string, event: SelectModifiers) => {
    if (event.shiftKey) editorActions.selectRange(id);
    else if (event.ctrlKey || event.metaKey) toggleSelect(id);
    else select(id);
  };

  // Keep keyboard focus in the editor after the focused block is deleted/cut.
  const refocus = () => window.setTimeout(() => scrollRef.current?.focus({ preventScroll: true }), 0);
  const isTyping = (target: EventTarget) => (target as HTMLElement).closest('input, textarea') !== null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (ctrl && key === 'a') {
      event.preventDefault();
      editorActions.selectAll();
    } else if (selectedIds.length === 0) {
      return;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      editorActions.removeSelection();
      refocus();
    } else if (ctrl && key === 'd') {
      event.preventDefault();
      editorActions.duplicateSelection();
    } else if (ctrl && (event.key === '/' || event.code === 'Slash' || event.code === 'NumpadDivide')) {
      // Ctrl+/ (on layouts where / needs Shift, e.g. Turkish Shift+7, event.key is still '/').
      event.preventDefault();
      editorActions.toggleDisabledSelection();
    } else if (event.key === 'F9') {
      event.preventDefault();
      editorActions.toggleBreakpointSelection();
    } else if (ctrl && event.key === 'F10' && selectedId) {
      // Run to here (Visual Studio's "run to cursor"): debug and stop before the selected block.
      event.preventDefault();
      useRunRequestStore.getState().ask({ mode: 'debug', stopAt: selectedId });
    } else if (event.key === 'Escape') {
      select(null);
    }
  };

  // Copy/cut/paste use the system clipboard as DSL text, so blocks can move between tasks and the Code tab.
  const handleCopy = (event: ClipboardEvent<HTMLDivElement>, cut: boolean) => {
    if (isTyping(event.target)) return;
    const text = editorActions.selectionText();
    if (!text) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', text);
    if (cut) {
      editorActions.removeSelection();
      refocus();
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target)) return;
    const text = event.clipboardData.getData('text/plain');
    if (!text.trim()) return;
    event.preventDefault();
    if (!editorActions.pasteText(text)) message.warning(t('The clipboard does not contain Botream commands.'));
  };

  return (
    <div
      className="flex h-full flex-col"
      onKeyDown={handleKeyDown}
      onCopy={(event) => handleCopy(event, false)}
      onCut={(event) => handleCopy(event, true)}
      onPaste={handlePaste}
    >
      {codeHasSyntaxErrors && (
        <Alert
          type="warning"
          showIcon
          banner
          message={t('The code has syntax errors, so blocks show the last valid version.')}
          action={
            <Button size="small" type="link" onClick={() => setMode('code')}>
              {t('Fix in code')}
            </Button>
          }
        />
      )}
      <div
        ref={scrollRef}
        tabIndex={-1}
        // select-none: Shift+click selects a range of blocks and must not highlight their text.
        className="flex-1 overflow-auto py-4 outline-none select-none"
        onClick={(event) => event.target === event.currentTarget && select(null)}
        // The left padding is the line-number column of the rows.
        style={{ paddingLeft: LINE_GUTTER, pointerEvents: codeHasSyntaxErrors ? 'none' : undefined, opacity: codeHasSyntaxErrors ? 0.6 : 1 }}
      >
        {rows.map((row) => (
          <CommandBlock
            key={row.id}
            row={row}
            selected={selected.has(row.id)}
            diagnostics={diagnosticsById.get(row.id) ?? NO_DIAGNOSTICS}
            selectorHealth={selectorHealth.get(row.id)}
            hiddenIssues={row.kind === 'command' && row.collapsed ? descendantIds(row.command).reduce((total, id) => total + (diagnosticsById.get(id)?.length ?? 0), 0) : 0}
            onSelect={handleSelect}
          />
        ))}
        <RootEndZone empty={commands.length === 0} />
      </div>
    </div>
  );
}