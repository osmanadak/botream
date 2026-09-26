import { useMemo, type KeyboardEvent } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Alert, Button } from 'antd';
import { AppstoreAddOutlined } from '@ant-design/icons';
import { validateCommands, type DslDiagnostic } from '@task1/shared';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { buildRows } from './blockRows';
import { CommandBlock } from './CommandBlock';
import { editorActions, useDragStore } from './editorActions';

export const ROOT_END_DROP_ID = 'root-end';

const NO_DIAGNOSTICS: readonly DslDiagnostic[] = [];

/** Drop zone after the last root command (also the empty-state target). */
function RootEndZone({ empty }: { empty: boolean }) {
  const { setNodeRef } = useDroppable({ id: ROOT_END_DROP_ID });
  const isTarget = useDragStore((state) => state.target?.rowId === ROOT_END_DROP_ID);
  const isDragging = useDragStore((state) => state.active !== null);

  if (empty) {
    return (
      <div
        ref={setNodeRef}
        className="mx-3.5 mt-2 flex flex-col items-center justify-center rounded-xl px-6 py-14 text-center"
        style={{
          border: `1.5px dashed ${isTarget ? palette.primary : '#d0d5dd'}`,
          background: isTarget ? palette.primarySoft : palette.surface,
        }}
      >
        <AppstoreAddOutlined style={{ fontSize: 28, color: palette.primary }} />
        <div style={{ marginTop: 12, fontWeight: 600, color: palette.textStrong }}>Start building your task</div>
        <div style={{ marginTop: 4, color: palette.textMuted, maxWidth: 360 }}>
          Drag a command from the left panel, or click one to add it here.
        </div>
        <Button className="mt-4" onClick={() => editorActions.add('comment')}>
          Add a comment
        </Button>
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
  const commands = useEditorStore((state) => state.commands);
  const selectedId = useEditorStore((state) => state.selectedId);
  const codeHasSyntaxErrors = useEditorStore((state) => state.codeHasSyntaxErrors);
  const select = useEditorStore((state) => state.select);
  const setMode = useEditorStore((state) => state.setMode);

  const rows = useMemo(() => buildRows(commands), [commands]);
  const diagnosticsById = useMemo(() => {
    const map = new Map<string, DslDiagnostic[]>();
    for (const diagnostic of validateCommands(commands)) {
      if (!diagnostic.commandId) continue;
      map.set(diagnostic.commandId, [...(map.get(diagnostic.commandId) ?? []), diagnostic]);
    }
    return map;
  }, [commands]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!selectedId || (event.target as HTMLElement).closest('input, textarea')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      editorActions.remove(selectedId);
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      editorActions.duplicate(selectedId);
    } else if (event.key === 'Escape') {
      select(null);
    }
  };

  return (
    <div className="flex h-full flex-col" onKeyDown={handleKeyDown}>
      {codeHasSyntaxErrors && (
        <Alert
          type="warning"
          showIcon
          banner
          message="The code has syntax errors, so blocks show the last valid version."
          action={
            <Button size="small" type="link" onClick={() => setMode('code')}>
              Fix in code
            </Button>
          }
        />
      )}
      <div
        className="flex-1 overflow-auto py-4"
        onClick={(event) => event.target === event.currentTarget && select(null)}
        style={{ pointerEvents: codeHasSyntaxErrors ? 'none' : undefined, opacity: codeHasSyntaxErrors ? 0.6 : 1 }}
      >
        {rows.map((row) => (
          <CommandBlock
            key={row.id}
            row={row}
            selected={row.id === selectedId}
            diagnostics={diagnosticsById.get(row.id) ?? NO_DIAGNOSTICS}
            onSelect={select}
          />
        ))}
        <RootEndZone empty={commands.length === 0} />
      </div>
    </div>
  );
}
