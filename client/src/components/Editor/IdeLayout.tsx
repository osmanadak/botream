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
import { App, Button, ConfigProvider, Segmented, Spin } from 'antd';
import { AppstoreOutlined, CodeOutlined, LockOutlined, PlusOutlined } from '@ant-design/icons';
import { findNode, isWithin, type Command, type TreeLocation } from '@botream/shared';
import { CommandPalette } from '@/components/CommandPalette/CommandPalette';
import { ErrorBoundary } from '@/components/Common/ErrorBoundary';
import { PropertiesPanel } from '@/components/PropertiesPanel/PropertiesPanel';
import { VariablesPanel } from '@/components/Variables/VariablesPanel';
import { getLocale, t } from '@/i18n';
import { useEditorStore, type EditorMode } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { BlocksEditor, ROOT_END_DROP_ID } from './BlocksEditor';
import { resolveDrop, type BlockRow, type DropPosition } from './blockRows';
import { ClauseIconTile, CommandIconTile, commandLabel } from './commandVisuals';
import { editorActions, useDragStore, type DragSource, type DropTarget } from './editorActions';
import { QuickAdd, useQuickAdd, useQuickAddShortcut } from './QuickAdd';

const CodeEditor = lazy(() => import('./CodeEditor').then((module) => ({ default: module.CodeEditor })));

function ResizeHandle() {
  return (
    <Separator className="group relative w-px" style={{ background: palette.border }}>
      <span className="absolute inset-y-0 -left-1 -right-1 group-hover:bg-slate-200" />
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
  if (active.source === 'clause') {
    return (
      <div
        className="inline-flex items-center gap-2.5 rounded-lg px-3 py-2"
        style={{ background: palette.surface, border: `1px solid ${palette.primary}`, boxShadow: '0 12px 28px rgba(16,24,40,0.16)' }}
      >
        <ClauseIconTile type={active.clause} />
        <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>{commandLabel(active.clause)}</span>
      </div>
    );
  }
  const type = active.source === 'palette' ? active.type : (findNode(commands, active.id)?.node as Command | undefined)?.type;
  if (!type) return null;
  const count = active.source === 'block' ? draggedIds(active.id).length : 1;
  return (
    <div
      className="inline-flex items-center gap-2.5 rounded-lg px-3 py-2"
      style={{ background: palette.surface, border: `1px solid ${palette.primary}`, boxShadow: '0 12px 28px rgba(16,24,40,0.16)' }}
    >
      <CommandIconTile type={type} />
      <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>{commandLabel(type)}</span>
      {count > 1 && (
        <span className="rounded-full px-2" style={{ background: palette.primary, color: '#fff', fontSize: 11, fontWeight: 600 }}>
          {t('+{count} more', { count: count - 1 })}
        </span>
      )}
    </div>
  );
}

/** Blocks moved by dragging id: the whole selection if id is part of it, else just id. */
function draggedIds(id: string): string[] {
  const { selectedIds } = useEditorStore.getState();
  return selectedIds.includes(id) ? selectedIds : [id];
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
  const { message } = App.useApp();
  const mode = useEditorStore((state) => state.mode);
  const setMode = useEditorStore((state) => state.setMode);
  const commands = useEditorStore((state) => state.commands);
  const readOnly = useEditorStore((state) => state.readOnly);
  const active = useDragStore((state) => state.active);
  const setActive = useDragStore((state) => state.setActive);
  const setTarget = useDragStore((state) => state.setTarget);

  const [leftTab, setLeftTab] = useState<'commands' | 'variables'>('commands');
  useQuickAddShortcut(!readOnly && mode === 'blocks');
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const handleDragStart = (event: DragStartEvent) => {
    if (readOnly) return;
    setActive((event.active.data.current as DragSource | undefined) ?? null);
  };

  /**
   * Where the dragged item would land for the current pointer position. Used both while dragging
   * (indicator) and on drop, so what the user sees is exactly what happens.
   */
  const computeDrop = (event: DragMoveEvent | DragEndEvent): { target: DropTarget; location: TreeLocation; row?: BlockRow } | null => {
    const { over, active: dragged } = event;
    const source = dragged.data.current as DragSource | undefined;
    if (!over || !source) return null;
    const currentCommands = useEditorStore.getState().commands;
    if (over.id === ROOT_END_DROP_ID) {
      return { target: { rowId: ROOT_END_DROP_ID, position: 'after' }, location: { container: null, index: currentCommands.length } };
    }

    const row = (over.data.current as { row?: BlockRow } | undefined)?.row;
    const translated = dragged.rect.current.translated;
    if (!row || !translated) return null;

    const nodeId = rowNodeId(row);
    if (source.source === 'block' && nodeId && draggedIds(source.id).some((id) => isWithin(currentCommands, id, nodeId))) {
      return null;
    }

    const centerY = translated.top + translated.height / 2;
    const position: DropPosition = centerY < over.rect.top + over.rect.height / 2 ? 'before' : 'after';
    return { target: { rowId: row.id, position }, location: resolveDrop(currentCommands, row, position), row };
  };

  const handleDragMove = (event: DragMoveEvent) => setTarget(computeDrop(event)?.target ?? null);

  const handleDragEnd = (event: DragEndEvent) => {
    const source = event.active.data.current as DragSource | undefined;
    const drop = computeDrop(event);
    setActive(null);
    if (!source || !drop || readOnly) return;

    if (source.source === 'clause') {
      // Sections join the if/try block they are dropped on (or into).
      const problem = editorActions.addClauseNear(drop.row ? rowNodeId(drop.row) : null, source.clause);
      if (problem) message.warning(problem);
    } else if (source.source === 'palette') editorActions.add(source.type, drop.location);
    else if (draggedIds(source.id).length > 1) editorActions.moveSelection(drop.location);
    else editorActions.move(source.id, drop.location);
  };

  const center = useMemo(
    () =>
      mode === 'blocks' ? (
        <ErrorBoundary key="blocks" area={t('blocks editor')} compact>
          <BlocksEditor />
        </ErrorBoundary>
      ) : (
        <ErrorBoundary key="code" area={t('code editor')} compact>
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
                  {(tab === 'commands' ? t('Commands') : t('Variables')).toLocaleUpperCase(getLocale())}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
              <ErrorBoundary key={leftTab} area={leftTab === 'commands' ? t('command palette') : t('variables panel')} compact>
                {leftTab === 'commands' ? (
                  readOnly ? (
                    <div className="flex flex-col items-center gap-2 px-6 py-10 text-center" style={{ color: palette.textMuted, fontSize: 13 }}>
                      <LockOutlined style={{ fontSize: 20, color: palette.textSubtle }} />
                      {t('Read-only. Pull the task to add or change commands.')}
                    </div>
                  ) : (
                    <CommandPalette />
                  )
                ) : (
                  <ConfigProvider componentDisabled={readOnly}>
                    <VariablesPanel />
                  </ConfigProvider>
                )}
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
                  { value: 'blocks', label: t('Blocks'), icon: <AppstoreOutlined /> },
                  { value: 'code', label: t('Code'), icon: <CodeOutlined /> },
                ]}
              />
              <span className="flex items-center gap-2" style={{ color: palette.textSubtle, fontSize: 12 }}>
                {!readOnly && mode === 'blocks' && (
                  <Button size="small" icon={<PlusOutlined />} onClick={() => useQuickAdd.getState().setOpen(true)}>
                    {t('Add command')} <span style={{ color: palette.textSubtle, marginLeft: 4 }}>Ctrl+K</span>
                  </Button>
                )}
                {readOnly
                  ? t('Read-only · F9 breakpoint')
                  : mode === 'blocks'
                  ? t('Del to delete · Ctrl+D to duplicate · Ctrl+/ to disable · F9 breakpoint')
                  : t('Ctrl+Space for suggestions · F2 to insert a variable · F9 breakpoint')}
              </span>
            </div>
            <div className="min-h-0 flex-1">{center}</div>
          </div>
        </Panel>
        <ResizeHandle />
        <Panel defaultSize={340} minSize={280} maxSize={520} style={{ background: palette.surface }}>
          <div className="flex h-full flex-col">
            <PanelTitle>{t('Properties').toLocaleUpperCase(getLocale())}</PanelTitle>
            <div className="min-h-0 flex-1">
              <ErrorBoundary area={t('properties panel')} compact>
                <ConfigProvider componentDisabled={readOnly}>
                  <PropertiesPanel />
                </ConfigProvider>
              </ErrorBoundary>
            </div>
          </div>
        </Panel>
      </Group>
      <DragOverlay dropAnimation={null}>{active ? <DragPreview active={active} commands={commands} /> : null}</DragOverlay>
      {!readOnly && <QuickAdd />}
    </DndContext>
  );
}