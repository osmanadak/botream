import type { CSSProperties } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { App, Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import {
  BlockOutlined,
  BugOutlined,
  CaretDownOutlined,
  CaretRightFilled,
  CaretRightOutlined,
  CopyOutlined,
  DeleteOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  ForwardOutlined,
  HolderOutlined,
  MedicineBoxOutlined,
  MoreOutlined,
  PlusOutlined,
  ScissorOutlined,
  ThunderboltOutlined,
  VerticalAlignBottomOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import {
  canRemoveClause,
  canRunFrom,
  COMMAND_DEFINITIONS,
  continuesOnError,
  findNode,
  summarizeCommand,
  type Command,
  type CommandSelectorHealth,
  type DslDiagnostic,
  type SelectorStatus,
} from '@botream/shared';
import { runSelectionNow } from '@/components/Execution/runNow';
import { selectorStatusText, similarity } from '@/components/SelectorHealth/selectorStatus';
import { formatRelativeTime } from '@/utils/format';
import { useHealedCommands } from '@/hooks/useHealings';
import { t } from '@/i18n';
import { useDebugStore } from '@/store/debugStore';
import { useEditorStore } from '@/store/editorStore';
import { useRunRequestStore } from '@/store/runRequestStore';
import { palette } from '@/theme/themeConfig';
import { KeysText } from '@/components/PropertiesPanel/KeysInput';
import { dropDepth, type BlockRow } from './blockRows';
import { CommandIconTile, commandColors, commandLabel, iconForParams } from './commandVisuals';
import { blockSections, canAddSection, editorActions, useDragStore } from './editorActions';

const INDENT = 22;
const ROW_GAP = 6;
/** Rows that do not run (disabled, or inside a disabled block). */
const INACTIVE_OPACITY = 0.45;
/** Width of the line-number column left of the rows (the editor adds it as padding). */
export const LINE_GUTTER = 34;

/** The row's line in the DSL text, in the gutter: the number logs, errors and the debugger refer to. */
function LineNumber({ line, height }: { line: number; height: number }) {
  if (line <= 0) return null;
  return (
    <span
      className="absolute text-right select-none"
      style={{ left: -LINE_GUTTER, width: LINE_GUTTER - 10, top: 0, lineHeight: `${height}px`, color: palette.textSubtle, fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
      aria-hidden
    >
      {line}
    </span>
  );
}

/** Modifier keys of the click that selected a block. */
export interface SelectModifiers {
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

interface CommandBlockProps {
  row: BlockRow;
  selected: boolean;
  diagnostics: readonly DslDiagnostic[];
  /** Problems inside a folded block, shown on its header. */
  hiddenIssues?: number;
  /** The element's selector needs attention according to recent runs (selector health). */
  selectorHealth?: CommandSelectorHealth;
  onSelect: (id: string, modifiers: SelectModifiers) => void;
}

/** Badge colours of the selector states that need attention (as on the Selector health page). */
const SELECTOR_BADGE: Record<Exclude<SelectorStatus, 'Healthy'>, { background: string; color: string }> = {
  Broken: { background: '#fef3f2', color: palette.danger },
  Healed: { background: '#fffaeb', color: '#b54708' },
  Fallback: { background: '#fefbe8', color: '#a15c07' },
  Drifting: { background: '#eff8ff', color: '#175cd3' },
};

/** The selector health of an element command, on its block: what happened in recent runs. */
function SelectorHealthBadge({ health }: { health: CommandSelectorHealth }) {
  if (health.status === 'Healthy') return null;
  const { label, hint } = selectorStatusText(health.status);
  return (
    <Tooltip
      title={
        <div>
          <div>{hint}</div>
          <div style={{ marginTop: 4, opacity: 0.85 }}>
            {health.lastScore === null
              ? t('Selector health: latest run {time}, {runs} runs in the last 7 days.', { time: formatRelativeTime(health.lastAt), runs: health.runs })
              : t('Selector health: similarity {score} in the latest run ({time}), {runs} runs in the last 7 days.', {
                  score: similarity(health.lastScore),
                  time: formatRelativeTime(health.lastAt),
                  runs: health.runs,
                })}
          </div>
        </div>
      }
    >
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5" style={{ ...SELECTOR_BADGE[health.status], fontSize: 11, fontWeight: 600 }}>
        <WarningOutlined /> {label}
      </span>
    </Tooltip>
  );
}

/** Fold/unfold arrow of a block command, in the gutter left of its card. */
function FoldToggle({ id, depth, collapsed }: { id: string; depth: number; collapsed: boolean }) {
  return (
    <Tooltip title={collapsed ? t('Expand') : t('Collapse')} mouseEnterDelay={0.5}>
      <button
        type="button"
        aria-label={collapsed ? t('Expand block') : t('Collapse block')}
        aria-expanded={!collapsed}
        onClick={(event) => {
          event.stopPropagation();
          useEditorStore.getState().toggleCollapsed(id);
        }}
        className="absolute top-0 z-10 flex h-10 cursor-pointer items-center justify-center rounded border-0 bg-transparent p-0 hover:bg-gray-100"
        style={{ left: depth * INDENT, width: 14, color: palette.textMuted, fontSize: 12 }}
      >
        {collapsed ? <CaretRightOutlined /> : <CaretDownOutlined />}
      </button>
    </Tooltip>
  );
}

/** Vertical guide lines that show nesting. */
function IndentGuides({ depth }: { depth: number }) {
  return (
    <>
      {Array.from({ length: depth }, (_, level) => (
        <span
          key={level}
          className="pointer-events-none absolute top-0 bottom-0"
          style={{ left: 14 + level * INDENT + 12, width: 1, background: palette.border }}
        />
      ))}
    </>
  );
}

function DropIndicator({ depth, position }: { depth: number; position: 'before' | 'after' }) {
  return (
    <span
      className="pointer-events-none absolute right-2 z-10"
      style={{
        left: 14 + depth * INDENT,
        [position === 'before' ? 'top' : 'bottom']: -ROW_GAP / 2 - 1,
        height: 2,
        borderRadius: 2,
        background: palette.primary,
        boxShadow: `0 0 0 2px ${palette.primarySoft}`,
      }}
    />
  );
}

function ErrorTooltipText({ diagnostics }: { diagnostics: readonly DslDiagnostic[] }) {
  return (
    <ul style={{ margin: 0, paddingLeft: 16 }}>
      {diagnostics.map((diagnostic, index) => (
        <li key={index}>{diagnostic.message}</li>
      ))}
    </ul>
  );
}

const BREAKPOINT_COLOR = '#e5484d';

/** The debugger breakpoint of a block: a red dot at the start of the card (a faint ring on hover when unset). */
function BreakpointDot({ active, disabled, onToggle }: { active: boolean; disabled: boolean; onToggle: () => void }) {
  const title = disabled
    ? t('A disabled block does not run, so a debug run does not stop here (F9)')
    : active
      ? t('Remove breakpoint (F9)')
      : t('Add breakpoint (F9): a debug run stops before this block');
  return (
    <Tooltip title={title} mouseEnterDelay={0.5}>
      <button
        type="button"
        aria-label={active ? t('Remove breakpoint') : t('Add breakpoint')}
        aria-pressed={active}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
        // Not a drag start.
        onPointerDown={(event) => event.stopPropagation()}
        className={`h-3 w-3 shrink-0 cursor-pointer rounded-full p-0 ${active ? '' : 'opacity-0 group-hover:opacity-100'}`}
        // On a disabled block the dot is hollow: it is kept, but nothing stops there.
        style={{ border: `1.5px solid ${active ? BREAKPOINT_COLOR : '#f4a3a6'}`, background: active && !disabled ? BREAKPOINT_COLOR : 'transparent' }}
      />
    </Tooltip>
  );
}

/** Menu Copy/Cut: writes the selection's DSL to the system clipboard. */
async function copyToClipboard(cut: boolean): Promise<void> {
  const text = editorActions.selectionText();
  if (!text) return;
  await navigator.clipboard.writeText(text);
  if (cut) editorActions.removeSelection();
}

export function CommandBlock({ row, selected, diagnostics, hiddenIssues = 0, selectorHealth, onSelect }: CommandBlockProps) {
  const selectionSize = useEditorStore((state) => state.selectedIds.length);
  // For the menu label: Enable when everything selected (or this block alone) is disabled.
  const selectionAllDisabled = useEditorStore((state) =>
    selected && state.selectedIds.length > 1
      ? state.selectedIds.every((id) => {
          const found = findNode(state.commands, id);
          return found === null || found.isClause || (found.node as Command).disabled === true;
        })
      : false,
  );
  const draggableId = row.kind === 'command' ? row.id : `static:${row.id}`;
  const { setNodeRef: setDragRef, listeners, attributes, isDragging } = useDraggable({
    id: draggableId,
    data: { source: 'block', id: row.id },
    disabled: row.kind !== 'command',
  });
  const { setNodeRef: setDropRef } = useDroppable({ id: `row:${row.id}`, data: { row } });
  const target = useDragStore((state) => (state.target?.rowId === row.id ? state.target.position : null));
  // A try keeps at least one of its catch / finally sections.
  const clauseRemovable = useEditorStore((state) => row.kind === 'clause' && canRemoveClause(state.commands, row.id));
  const taskId = useEditorStore((state) => state.taskId);
  const hasBreakpoint = useDebugStore((state) => row.kind === 'command' && taskId !== null && (state.breakpoints[taskId]?.includes(row.id) ?? false));
  // Where a debug run is stopped: before this block, or at its error.
  const stoppedHere = useDebugStore((state) => (state.paused?.commandId === row.id ? (state.paused.reason ?? 'pause') : null));
  const healed = useHealedCommands((state) => state.ids.has(row.id));
  // Run this block now: needs a debug run of this editor stopped somewhere.
  const debugStopped = useDebugStore((state) => state.session !== null && state.paused !== null);
  const { message } = App.useApp();

  const hasErrors = diagnostics.length > 0;
  // A block whose only problem is unfilled required fields is "incomplete", not broken.
  const isIncomplete = hasErrors && diagnostics.every((diagnostic) => diagnostic.code === 'missing-param' || diagnostic.severity === 'warning');
  const outerStyle: CSSProperties = {
    paddingLeft: 14 + row.depth * INDENT,
    paddingRight: 8,
    marginBottom: ROW_GAP,
    opacity: row.inactive ? INACTIVE_OPACITY : undefined,
  };

  if (row.kind === 'empty') {
    return (
      <div ref={setDropRef} className="relative" style={outerStyle}>
        <IndentGuides depth={row.depth} />
        <div
          className="flex h-9 items-center rounded-lg px-3"
          style={{
            border: `1px dashed ${target ? palette.primary : '#d8dce3'}`,
            background: target ? palette.primarySoft : 'transparent',
            color: palette.textSubtle,
            fontSize: 13,
          }}
        >
          {t('Drop commands here')}
        </div>
      </div>
    );
  }

  if (row.kind === 'end') {
    return (
      <div ref={setDropRef} className="relative" style={{ ...outerStyle, marginBottom: ROW_GAP + 4 }}>
        <LineNumber line={row.line} height={24} />
        <IndentGuides depth={row.depth} />
        {target && <DropIndicator depth={dropDepth(row, target)} position={target} />}
        <div className="flex h-6 items-center gap-2 pl-3" style={{ color: palette.textSubtle, fontSize: 12 }}>
          <span className="inline-block h-px w-3" style={{ background: '#d0d5dd' }} />
          {t('End {command}', { command: commandLabel(row.block.type).toLowerCase() })}
          {blockSections(row.block.type).length > 0 && (
            <span className="ml-2 flex gap-1">
              {blockSections(row.block.type)
                .filter((clause) => canAddSection(row.block, clause))
                .map((clause) => (
                  <button
                    key={clause}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      editorActions.addClause(row.block.id, clause);
                    }}
                    className="cursor-pointer rounded-md border-0 px-1.5 py-0.5 hover:bg-slate-200"
                    style={{ background: 'transparent', color: '#6d28d9', fontSize: 12, fontWeight: 500 }}
                  >
                    + {commandLabel(clause)}
                  </button>
                ))}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (row.kind === 'clause') {
    const optional = clauseRemovable;
    const summary = summarizeCommand(row.clause);
    return (
      <div ref={setDropRef} className="group relative" style={outerStyle}>
        <LineNumber line={row.line} height={32} />
        <IndentGuides depth={row.depth} />
        {target && <DropIndicator depth={dropDepth(row, target)} position={target} />}
        <div
          role="button"
          tabIndex={0}
          onClick={(event) => onSelect(row.id, event)}
          onKeyDown={(event) => event.key === 'Enter' && onSelect(row.id, event)}
          className="flex h-8 cursor-pointer items-center gap-2 rounded-lg px-3"
          style={{
            background: selected ? palette.primarySoft : 'transparent',
            border: `1px solid ${selected ? palette.primary : isIncomplete ? '#fedf89' : hasErrors ? palette.danger : 'transparent'}`,
          }}
        >
          <span
            className="rounded-md px-2 py-0.5"
            style={{ background: '#f3effe', color: '#6d28d9', fontSize: 12, fontWeight: 600 }}
          >
            {commandLabel(row.clause.type)}
          </span>
          <span className="truncate" style={{ color: palette.textMuted, fontSize: 13 }}>
            {summary}
          </span>
          {optional && (
            <Button
              size="small"
              type="text"
              aria-label={t('Remove {clause}', { clause: row.clause.type })}
              icon={<DeleteOutlined />}
              className="ml-auto opacity-0 group-hover:opacity-100"
              onClick={(event) => {
                event.stopPropagation();
                editorActions.remove(row.id);
              }}
            />
          )}
        </div>
      </div>
    );
  }

  const { command } = row;
  const definition = COMMAND_DEFINITIONS[command.type];
  const summary = summarizeCommand(command);
  const colors = commandColors(command.type);
  const isBlock = definition.kind === 'block';
  // The task error handler runs outside the normal flow: a tinted card tells it apart.
  const isErrorHandler = command.type === 'onerror';

  // Menu actions apply to the whole selection when this block is part of it, otherwise to this block alone.
  const inMultiSelection = selected && selectionSize > 1;
  const countLabel = (verb: string) => (inMultiSelection ? t('{action} {count} blocks', { action: verb, count: selectionSize }) : verb);
  const withSelection = (action: () => void) => {
    if (!inMultiSelection) useEditorStore.getState().select(command.id);
    action();
  };

  // Run from here: only main-level commands (not inside if, loop or try).
  const runnable = canRunFrom(useEditorStore.getState().commands, command.id);
  const notRunnable = t('Only for commands on the main level (not inside if, loop or try)');
  const menuItems: MenuProps['items'] = [
    {
      key: 'run-from',
      icon: <CaretRightFilled />,
      label: runnable ? t('Run from here') : <span title={notRunnable}>{t('Run from here (main level only)')}</span>,
      disabled: !runnable,
      onClick: () => useRunRequestStore.getState().ask({ mode: 'run', startAt: command.id }),
    },
    {
      key: 'debug-from',
      icon: <BugOutlined />,
      label: runnable ? t('Debug from here') : <span title={notRunnable}>{t('Debug from here (main level only)')}</span>,
      disabled: !runnable,
      onClick: () => useRunRequestStore.getState().ask({ mode: 'debug', startAt: command.id }),
    },
    {
      key: 'run-to',
      icon: <VerticalAlignBottomOutlined />,
      label: (
        <span title={t('Debugs the task and stops before this block: then try blocks with Run this block now')}>
          {t('Run to here')} <span style={{ color: palette.textSubtle }}>Ctrl+F10</span>
        </span>
      ),
      onClick: () => useRunRequestStore.getState().ask({ mode: 'debug', stopAt: command.id }),
    },
    {
      key: 'run-now',
      icon: <ThunderboltOutlined />,
      disabled: !debugStopped,
      label: (
        <span
          title={
            debugStopped
              ? t('Runs it in the stopped debug run, as it is now (saved or not); the run stays stopped')
              : t('Needs a debug run stopped at a breakpoint (Run to here)')
          }
        >
          {countLabel(t('Run this block now'))} <span style={{ color: palette.textSubtle }}>Ctrl+Shift+Enter</span>
        </span>
      ),
      onClick: () =>
        withSelection(() => {
          void runSelectionNow().then((outcome) =>
            outcome.ok
              ? message.success(
                  outcome.count === 1 ? t('Ran 1 block; the run is still stopped') : t('Ran {count} blocks; the run is still stopped', { count: outcome.count }),
                )
              : message.warning(outcome.message),
          );
        }),
    },
    { type: 'divider' as const },
    ...(command.type === 'if'
      ? [
          { key: 'elseif', icon: <PlusOutlined />, label: t('Add {clause}', { clause: 'else if' }), onClick: () => editorActions.addClause(command.id, 'elseif') },
          {
            key: 'else',
            icon: <PlusOutlined />,
            label: t('Add {clause}', { clause: 'else' }),
            disabled: command.branches?.some((clause) => clause.type === 'else'),
            onClick: () => editorActions.addClause(command.id, 'else'),
          },
          { type: 'divider' as const },
        ]
      : []),
    ...(command.type === 'try' || command.type === 'switch'
      ? [
          ...blockSections(command.type).map((clause) => ({
            key: clause,
            icon: <PlusOutlined />,
            label: t('Add {clause}', { clause }),
            disabled: !canAddSection(command, clause),
            onClick: () => editorActions.addClause(command.id, clause),
          })),
          { type: 'divider' as const },
        ]
      : []),
    {
      key: 'breakpoint',
      icon: <BugOutlined />,
      label: countLabel(hasBreakpoint ? t('Remove breakpoint') : t('Add breakpoint')),
      extra: 'F9',
      onClick: () => withSelection(editorActions.toggleBreakpointSelection),
    },
    { type: 'divider' as const },
    { key: 'copy', icon: <CopyOutlined />, label: countLabel(t('Copy')), extra: 'Ctrl+C', onClick: () => withSelection(() => void copyToClipboard(false)) },
    { key: 'cut', icon: <ScissorOutlined />, label: countLabel(t('Cut')), extra: 'Ctrl+X', onClick: () => withSelection(() => void copyToClipboard(true)) },
    { key: 'duplicate', icon: <BlockOutlined />, label: countLabel(t('Duplicate')), extra: 'Ctrl+D', onClick: () => withSelection(editorActions.duplicateSelection) },
    {
      key: 'disable',
      icon: (inMultiSelection ? selectionAllDisabled : command.disabled) ? <EyeOutlined /> : <EyeInvisibleOutlined />,
      label: countLabel((inMultiSelection ? selectionAllDisabled : command.disabled) ? t('Enable') : t('Disable')),
      extra: 'Ctrl+/',
      onClick: () => withSelection(editorActions.toggleDisabledSelection),
    },
    { type: 'divider' as const },
    {
      key: 'delete',
      icon: <DeleteOutlined />,
      label: countLabel(t('Delete')),
      extra: 'Del',
      danger: true,
      onClick: () => withSelection(editorActions.removeSelection),
    },
  ];

  const card = (
    <div
      ref={setDragRef}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      aria-selected={selected}
      onClick={(event) => onSelect(command.id, event)}
      className="flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 transition-shadow"
      style={{
        background: stoppedHere ? (stoppedHere === 'error' ? '#fef3f2' : '#fffbeb') : selected ? '#fbfbff' : isErrorHandler ? '#fffbfa' : palette.surface,
        border: `1px solid ${stoppedHere ? (stoppedHere === 'error' ? palette.danger : '#f59e0b') : selected ? palette.primary : isIncomplete ? '#fedf89' : hasErrors ? '#fda29b' : palette.border}`,
        // Block commands get a colored accent on the left edge.
        boxShadow: [
          isBlock ? `inset 3px 0 0 ${colors.color}` : null,
          stoppedHere ? `0 0 0 3px ${stoppedHere === 'error' ? '#fee4e2' : '#fef0c7'}` : selected ? `0 0 0 3px ${palette.primarySoft}` : '0 1px 2px rgba(16,24,40,0.04)',
        ]
          .filter(Boolean)
          .join(', '),
        opacity: isDragging ? 0.4 : 1,
      }}
    >
      <BreakpointDot active={hasBreakpoint} disabled={command.disabled === true} onToggle={() => taskId !== null && useDebugStore.getState().toggleBreakpoint(taskId, command.id)} />
      <HolderOutlined className="opacity-0 group-hover:opacity-60" style={{ color: palette.textSubtle, fontSize: 12 }} />
      <CommandIconTile type={command.type} icon={iconForParams(command.type, command.params)} />
      <span style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13, whiteSpace: 'nowrap' }}>
        {commandLabel(command.type)}
      </span>
      <span
        className="min-w-0 flex-1 truncate"
        style={{
          color: command.type === 'comment' ? '#667085' : palette.textMuted,
          fontStyle: command.type === 'comment' ? 'italic' : undefined,
          fontSize: 13,
        }}
      >
        {typeof command.params.keys === 'string' ? <KeysText text={summary} /> : summary}
      </span>
      {row.kind === 'command' && row.collapsed && (
        <span className="shrink-0 rounded-full px-2 py-0.5" style={{ background: '#f3effe', color: '#6d28d9', fontSize: 11, fontWeight: 600 }}>
          {row.hiddenCount === 1 ? t('1 command') : t('{count} commands', { count: row.hiddenCount })}
        </span>
      )}
      {hiddenIssues > 0 && (
        <Tooltip title={t('Problems inside this folded block')}>
          <span className="shrink-0 rounded-full px-2 py-0.5" style={{ background: '#fef3f2', color: palette.danger, fontSize: 11, fontWeight: 600 }}>
            {t('{count} inside', { count: hiddenIssues })}
          </span>
        </Tooltip>
      )}
      {stoppedHere && (
        <span
          className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5"
          style={{
            background: stoppedHere === 'error' ? '#fee4e2' : '#fef0c7',
            color: stoppedHere === 'error' ? palette.danger : '#b54708',
            fontSize: 11,
            fontWeight: 600,
          }}
        >
          <CaretRightFilled /> {stoppedHere === 'error' ? t('Failed here') : t('Stopped here')}
        </span>
      )}
      {isErrorHandler && (
        <Tooltip title={t('Runs only when an error that no catch handled is about to fail the task; it does not run in the normal flow.')}>
          <span className="shrink-0 rounded-full px-2 py-0.5" style={{ background: '#fee4e2', color: '#b42318', fontSize: 11, fontWeight: 600 }}>
            {t('Only when the task fails')}
          </span>
        </Tooltip>
      )}
      {continuesOnError(command) && (
        <Tooltip title={t('On error: continue. When this command fails (after its retries), the failure is logged and the task goes on with the next command.')}>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5" style={{ background: '#f2f4f7', color: '#475467', fontSize: 11, fontWeight: 600 }}>
            <ForwardOutlined /> {t('Continues on error')}
          </span>
        </Tooltip>
      )}
      {healed && (
        <Tooltip
          title={t('Self-healed during a run: the element was not found and a similar one was used. Select the block to apply or dismiss the suggestion.')}
        >
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5" style={{ background: '#fffaeb', color: '#b54708', fontSize: 11, fontWeight: 600 }}>
            <MedicineBoxOutlined /> {t('Healed')}
          </span>
        </Tooltip>
      )}
      {/* A healing suggestion already says "Healed" (and offers the fix in the properties). */}
      {selectorHealth && !(healed && selectorHealth.status === 'Healed') && <SelectorHealthBadge health={selectorHealth} />}
      {command.disabled ? (
        <span className="shrink-0 rounded-full px-2 py-0.5" style={{ background: '#f2f4f7', color: palette.textMuted, fontSize: 11, fontWeight: 600 }}>
          {t('Disabled')}
        </span>
      ) : isIncomplete ? (
        <span
          className="shrink-0 rounded-full px-2 py-0.5"
          style={{ background: '#fffaeb', color: '#b54708', fontSize: 11, fontWeight: 600 }}
        >
          {diagnostics.every((diagnostic) => diagnostic.severity === 'warning') ? t('Check') : t('Needs setup')}
        </span>
      ) : (
        hasErrors && (
          <span
            className="shrink-0 rounded-full px-2 py-0.5"
            style={{ background: '#fef3f2', color: palette.danger, fontSize: 11, fontWeight: 600 }}
          >
            {diagnostics.length === 1 ? t('1 issue') : t('{count} issues', { count: diagnostics.length })}
          </span>
        )
      )}
      <Dropdown
        // Menu clicks bubble through the React tree to the card, which would re-select this block.
        menu={{ items: menuItems, onClick: ({ domEvent }) => domEvent.stopPropagation() }}
        trigger={['click']}
        placement="bottomRight"
      >
        <Button
          size="small"
          type="text"
          aria-label={t('More actions for {command}', { command: command.type })}
          icon={<MoreOutlined />}
          className="shrink-0 opacity-0 group-hover:opacity-100"
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        />
      </Dropdown>
    </div>
  );

  return (
    <div ref={setDropRef} className="group relative" style={outerStyle} data-row-id={command.id}>
      <LineNumber line={row.line} height={42} />
      <IndentGuides depth={row.depth} />
      {row.kind === 'command' && command.body && <FoldToggle id={command.id} depth={row.depth} collapsed={row.collapsed} />}
      {target && <DropIndicator depth={dropDepth(row, target)} position={target} />}
      {hasErrors ? (
        <Tooltip title={<ErrorTooltipText diagnostics={diagnostics} />} placement="topLeft" mouseEnterDelay={0.4}>
          {card}
        </Tooltip>
      ) : (
        card
      )}
    </div>
  );
}
