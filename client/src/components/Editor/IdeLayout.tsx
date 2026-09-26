import { lazy, Suspense, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { Group, Panel, Separator } from 'react-resizable-panels';
import { Segmented, Spin } from 'antd';
import { AppstoreOutlined, CodeOutlined } from '@ant-design/icons';
import { findNode, isWithin, type Command } from '@task1/shared';
import { CommandPalette } from '@/components/CommandPalette/CommandPalette';
import { ErrorBoundary } from '@/components/Common/ErrorBoundary';
import { PropertiesPanel } from '@/components/PropertiesPanel/PropertiesPanel';
import { VariablesPanel } from '@/components/Variables/VariablesPanel';
import { useEditorStore, type EditorMode } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { BlocksEditor, ROOT_END_DROP_ID } from './BlocksEditor';
import { resolveDrop, type BlockRow, type DropPosition } from './blockRows';
import { CommandIconTile, commandLabel } from './commandVisuals';
import { editorActions, useDragStore, type DragSource } from './editorActions';

const CodeEditor = lazy(() => import('./CodeEditor').then((module) => ({ default: module.CodeEditor })));

function ResizeHandle() {
  return (
    <Separator className="group relative w-px" style={{ background: palette.border }}>
      <span className="absolute inset-y-0 -left-1 -right-1 group-hover:bg-indigo-100" />
    </Separator>
  );
}

function PanelTitle({ children }: { children: string }) {
  return (
    <div
      className="flex h-11 shrink-0 items-center px-4"
      style={{ borderBottom: `1px solid ${palette.border}`, fontSize: 12, fontWeight: 600, letterSpacing: '0.05em', color: palette.textSubtle }}
    >
      {children}
    </div>
  );
}

function DragPreview({ active, commands }: { active: DragSource; commands: readonly Command[] }) {
  const type = active.source === 'palette' ? active.type : (findNode(commands, active.id)?.node as Command | undefined)?.type;
  if (!type) return null;
  return (
    <div
      className="inline-flex items-center gap-2.5 rounded-lg px-3 py-2"
      style={{ background: palette.surface, border: `1px solid ${palette.primary}`, boxShadow: '0 12px 28px rgba(16,24,40,0.16)' }}
    >
      <CommandIconTile type={type} />
      <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>{commandLabel(type)}</span>
    </div>
  );
}

/** Node id a drop row belongs to, used to forbid dropping a block into itself. */
function rowNodeId(row: BlockRow): string | null {
  switch (row.kind) {
    case 'command':
    case 'clause':
      return row.id;
    case 'end':
      return row.block.id;
    case 'empty':
      return row.container;
  }
}

export function IdeLayout() {
  const mode = useEditorStore((state) => state.mode);
  const setMode = useEditorStore((state) => state.setMode);
  const commands = useEditorStore((state) => state.commands);
  const active = useDragStore((state) => state.active);
  const setActive = useDragStore((state) => state.setActive);
  const setTarget = useDragStore((state) => state.setTarget);

  const [leftTab, setLeftTab] = useState<'commands' | 'variables'>('commands');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const handleDragStart = (event: DragStartEvent) => {
    setActive((event.active.data.current as DragSource | undefined) ?? null);
  };

  const handleDragMove = (event: DragMoveEvent) => {
    const { over, active: dragged } = event;
    const source = dragged.data.current as DragSource | undefined;
    if (!over || !source) return setTarget(null);
    if (over.id === ROOT_END_DROP_ID) return setTarget({ rowId: ROOT_END_DROP_ID, position: 'after' });

    const row = (over.data.current as { row?: BlockRow } | undefined)?.row;
    const translated = dragged.rect.current.translated;
    if (!row || !translated) return setTarget(null);

    const nodeId = rowNodeId(row);
    const currentCommands = useEditorStore.getState().commands;
    if (source.source === 'block' && nodeId && isWithin(currentCommands, source.id, nodeId)) return setTarget(null);

    const centerY = translated.top + translated.height / 2;
    const position: DropPosition = centerY < over.rect.top + over.rect.height / 2 ? 'before' : 'after';
    setTarget({ rowId: row.id, position });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const source = event.active.data.current as DragSource | undefined;
    const { target } = useDragStore.getState();
    setActive(null);
    if (!source || !target) return;

    const currentCommands = useEditorStore.getState().commands;
    let location;
    if (target.rowId === ROOT_END_DROP_ID) {
      location = { container: null, index: currentCommands.length };
    } else {
      const row = (event.over?.data.current as { row?: BlockRow } | undefined)?.row;
      if (!row) return;
      location = resolveDrop(currentCommands, row, target.position);
    }

    if (source.source === 'palette') editorActions.add(source.type, location);
    else editorActions.move(source.id, location);
  };

  const center = useMemo(
    () =>
      mode === 'blocks' ? (
        <ErrorBoundary key="blocks" area="blocks editor" compact>
          <BlocksEditor />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="code" area="code editor" compact>
          <Suspense fallback={<div className="flex h-full items-center justify-center"><Spin /></div>}>
            <CodeEditor />
          </Suspense>
        </ErrorBoundary>
      ),
    [mode],
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActive(null)}
    >
      <Group orientation="horizontal" className="h-full">
        <Panel defaultSize={240} minSize={200} maxSize={360} style={{ background: palette.surface }}>
          <div className="flex h-full flex-col">
            <div className="flex h-11 shrink-0 items-stretch gap-4 px-4" style={{ borderBottom: `1px solid ${palette.border}` }}>
              {(['commands', 'variables'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setLeftTab(tab)}
                  className="cursor-pointer border-0 bg-transparent px-0"
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    letterSpacing: '0.05em',
                    color: leftTab === tab ? palette.primary : palette.textSubtle,
                    boxShadow: leftTab === tab ? `inset 0 -2px 0 ${palette.primary}` : undefined,
                  }}
                >
                  {tab.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              <ErrorBoundary key={leftTab} area={leftTab === 'commands' ? 'command palette' : 'variables panel'} compact>
                {leftTab === 'commands' ? <CommandPalette /> : <VariablesPanel />}
              </ErrorBoundary>
            </div>
          </div>
        </Panel>
        <ResizeHandle />
        {/* Visible overflow + stacking so Monaco's context menu and widgets can extend over the side panels. */}
        <Panel minSize="30" style={{ overflow: 'visible', position: 'relative', zIndex: 1 }}>
          <div className="flex h-full flex-col" style={{ background: mode === 'blocks' ? palette.pageBg : palette.surface }}>
            <div
              className="flex h-11 shrink-0 items-center justify-between px-3"
              style={{ borderBottom: `1px solid ${palette.border}`, background: palette.surface }}
            >
              <Segmented<EditorMode>
                size="small"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'blocks', label: 'Blocks', icon: <AppstoreOutlined /> },
                  { value: 'code', label: 'Code', icon: <CodeOutlined /> },
                ]}
              />
              <span style={{ color: palette.textSubtle, fontSize: 12 }}>
                {mode === 'blocks'
                  ? 'Drag to reorder · Del to delete · Ctrl+D to duplicate'
                  : 'Ctrl+Space for suggestions · F2 to insert a variable'}
              </span>
            </div>
            <div className="min-h-0 flex-1">{center}</div>
          </div>
        </Panel>
        <ResizeHandle />
        <Panel defaultSize={340} minSize={280} maxSize={520} style={{ background: palette.surface }}>
          <div className="flex h-full flex-col">
            <PanelTitle>PROPERTIES</PanelTitle>
            <div className="min-h-0 flex-1">
              <ErrorBoundary area="properties panel" compact>
                <PropertiesPanel />
              </ErrorBoundary>
            </div>
          </div>
        </Panel>
      </Group>
      <DragOverlay dropAnimation={null}>{active ? <DragPreview active={active} commands={commands} /> : null}</DragOverlay>
    </DndContext>
  );
}
