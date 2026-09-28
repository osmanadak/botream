import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, App, Button, Empty, Space, Spin, Tag, Tooltip, Tree, type TreeDataNode } from 'antd';
import {
  ArrowDownOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  BugOutlined,
  CaretRightOutlined,
  LoadingOutlined,
  PauseOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { findNode, isCommandName, type DebugAction, type DebugState, type ExecutionLogDto } from '@task1/shared';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { debugService } from '@/services/debugService';
import { useDebugStore } from '@/store/debugStore';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { useElapsed, useFinishedNotice } from './executionNotices';

const MONOSPACE = "'Cascadia Code', Consolas, monospace";
/** Log lines kept in the panel (the full log stays on the execution page). */
const LOG_TAIL = 300;

const REASONS: Record<NonNullable<DebugState['reason']>, string> = {
  breakpoint: 'Breakpoint',
  step: 'Step',
  pause: 'Paused',
  error: 'Error',
};

const LEVEL_COLORS: Record<ExecutionLogDto['level'], string> = {
  Debug: palette.textSubtle,
  Info: palette.text,
  Warning: palette.warning,
  Error: palette.danger,
};

// ─── Variables ─────────────────────────────────────────────────────────

function preview(value: unknown): { text: string; color: string } {
  if (value === null || value === undefined) return { text: 'null', color: palette.textSubtle };
  if (typeof value === 'string') return { text: JSON.stringify(value), color: '#0f766e' };
  if (typeof value === 'number') return { text: String(value), color: '#1d4ed8' };
  if (typeof value === 'boolean') return { text: String(value), color: '#7c3aed' };
  if (Array.isArray(value)) return { text: `list (${value.length})`, color: palette.textMuted };
  return { text: `record (${Object.keys(value).length})`, color: palette.textMuted };
}

function variableNodes(entries: [string, unknown][], path: string): TreeDataNode[] {
  return entries.map(([name, value]) => {
    const key = `${path}/${name}`;
    const { text, color } = preview(value);
    const children =
      value !== null && typeof value === 'object'
        ? variableNodes(Array.isArray(value) ? value.map((item, index) => [`[${index}]`, item] as [string, unknown]) : Object.entries(value), key)
        : undefined;
    return {
      key,
      isLeaf: !children || children.length === 0,
      children,
      title: (
        <span style={{ fontFamily: MONOSPACE, fontSize: 12 }}>
          <span style={{ color: palette.textStrong }}>{name}</span>
          <span style={{ color: palette.textSubtle }}> = </span>
          <span style={{ color, wordBreak: 'break-all' }}>{text}</span>
        </span>
      ),
    };
  });
}

function VariablesView({ state }: { state: DebugState | null }) {
  const treeData = useMemo(() => variableNodes(Object.entries(state?.variables ?? {}), ''), [state]);
  if (!state) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center" style={{ color: palette.textSubtle, fontSize: 13 }}>
        Variables are shown when the run stops at a breakpoint, a step or an error.
      </div>
    );
  }
  if (treeData.length === 0) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No variables yet" />;
  return <Tree treeData={treeData} selectable={false} blockNode className="px-2 py-1" />;
}

// ─── Log ───────────────────────────────────────────────────────────────

function LogView({ logs }: { logs: ExecutionLogDto[] }) {
  const end = useRef<HTMLDivElement>(null);
  const tail = logs.slice(-LOG_TAIL);
  // A block body: newer Chrome returns a Promise from scrollIntoView, which must not become the effect's cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [logs.length]);
  return (
    <div className="px-3 py-2" style={{ fontFamily: MONOSPACE, fontSize: 12, lineHeight: '19px' }}>
      {tail.map((log) => (
        <div key={log.id} className="flex gap-2">
          <span style={{ color: palette.textSubtle, flexShrink: 0 }}>{new Date(log.timestamp).toLocaleTimeString()}</span>
          {log.lineNumber !== null && <span style={{ color: palette.textSubtle, flexShrink: 0 }}>L{log.lineNumber}</span>}
          <span style={{ color: LEVEL_COLORS[log.level], whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{log.message}</span>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

// ─── Panel ─────────────────────────────────────────────────────────────

/** Brings the command the run stopped at into view: selected in the blocks editor, revealed in code. */
function revealCommand(commandId: string): void {
  const editor = useEditorStore.getState();
  if (!findNode(editor.commands, commandId)) return;
  editor.select(commandId);
  // After the rows re-render (a folded ancestor opens), scroll the block into the middle.
  window.setTimeout(() => document.querySelector(`[data-row-id="${CSS.escape(commandId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
}

function ToolButton({ title, shortcut, icon, onClick, disabled, danger }: { title: string; shortcut: string; icon: ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <Tooltip title={`${title} (${shortcut})`}>
      <Button size="small" type="text" icon={icon} aria-label={title} onClick={onClick} disabled={disabled} danger={danger} />
    </Tooltip>
  );
}

interface DebugPanelProps {
  executionId: string;
  onClose: () => void;
}

/**
 * Debugging a run from the editor: where it stopped, the controls (also as F5 / F10 / F11 /
 * Shift+F11 / Shift+F5), the task's variables at that moment and the live log.
 */
export function DebugPanel({ executionId, onClose }: DebugPanelProps) {
  const { message } = App.useApp();
  const { execution, logs, finished, debugState } = useExecutionMonitor(executionId);
  const { cancel } = useExecutionMutations();
  const setPaused = useDebugStore((state) => state.setPaused);
  const [sending, setSending] = useState(false);
  const elapsed = useElapsed(execution);
  const commandId = debugState?.commandId;

  const finish = useCallback(() => {
    useDebugStore.getState().endSession();
    onClose();
  }, [onClose]);
  useFinishedNotice(execution, finished, finish);

  useEffect(() => {
    setPaused(debugState);
  }, [debugState, setPaused]);
  useEffect(() => {
    if (commandId) revealCommand(commandId);
  }, [commandId, debugState]);

  const paused = debugState !== null;
  const run = useCallback(
    async (action: DebugAction) => {
      setSending(true);
      const reply = await debugService.send({ executionId, action });
      setSending(false);
      if (!reply.ok) message.warning(reply.message ?? 'The debugger did not accept the command');
    },
    [executionId, message],
  );
  const stop = useCallback(async () => {
    try {
      await cancel.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not stop the task'));
    }
  }, [cancel, executionId, message]);

  // Visual Studio / VS Code keys. They work everywhere on the page, including the code editor.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action: DebugAction | 'stop' | null =
        event.key === 'F5' ? (event.shiftKey ? 'stop' : paused ? 'continue' : null)
        : event.key === 'F6' ? (paused ? null : 'pause')
        : event.key === 'F10' && paused ? 'stepOver'
        : event.key === 'F11' && paused ? (event.shiftKey ? 'stepOut' : 'stepInto')
        : null;
      if (!action) return;
      event.preventDefault();
      if (action === 'stop') void stop();
      else void run(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paused, run, stop]);

  const starting = !execution || execution.status === 'Pending';
  const location = debugState
    ? [
        debugState.line ? `line ${debugState.line}` : null,
        debugState.commandType && isCommandName(debugState.commandType) ? commandLabel(debugState.commandType) : debugState.commandType,
      ].filter(Boolean).join(' · ')
    : '';

  return (
    <div className="flex h-full flex-col" style={{ background: palette.surface, borderTop: `1px solid ${palette.border}` }}>
      <div className="flex h-10 shrink-0 items-center gap-3 px-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <span className="inline-flex items-center gap-1.5" style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.05em', color: palette.textSubtle }}>
          <BugOutlined /> DEBUG
        </span>
        <Space size={2}>
          <ToolButton title="Continue" shortcut="F5" icon={<CaretRightOutlined />} onClick={() => void run('continue')} disabled={!paused || sending} />
          <ToolButton title="Pause" shortcut="F6" icon={<PauseOutlined />} onClick={() => void run('pause')} disabled={paused || starting || sending} />
          <ToolButton title="Step over" shortcut="F10" icon={<ArrowRightOutlined />} onClick={() => void run('stepOver')} disabled={!paused || sending} />
          <ToolButton title="Step into" shortcut="F11" icon={<ArrowDownOutlined />} onClick={() => void run('stepInto')} disabled={!paused || sending} />
          <ToolButton title="Step out" shortcut="Shift+F11" icon={<ArrowUpOutlined />} onClick={() => void run('stepOut')} disabled={!paused || sending} />
          <ToolButton title="Stop" shortcut="Shift+F5" icon={<StopOutlined />} onClick={() => void stop()} disabled={cancel.isPending} danger />
        </Space>
        <div className="flex min-w-0 items-center gap-2" style={{ fontSize: 13 }}>
          {starting ? (
            <span style={{ color: palette.textMuted }}>
              <Spin indicator={<LoadingOutlined spin />} size="small" /> Starting on the agent…
            </span>
          ) : paused ? (
            <>
              <Tag color={debugState.reason === 'error' ? 'error' : 'warning'} bordered={false} style={{ marginInlineEnd: 0 }}>
                {debugState.reason ? REASONS[debugState.reason] : 'Paused'}
              </Tag>
              <span className="truncate" style={{ color: palette.text }}>Stopped before {location || 'the next command'}</span>
            </>
          ) : (
            <span style={{ color: palette.textMuted }}>
              <Spin indicator={<LoadingOutlined spin />} size="small" /> Running on {execution.agentName}…
            </span>
          )}
        </div>
        <span className="ml-auto shrink-0" style={{ color: palette.textSubtle, fontSize: 12 }}>
          {elapsed}
        </span>
      </div>
      {debugState?.reason === 'error' && debugState.error && (
        <Alert
          type="error"
          banner
          showIcon
          message={debugState.error}
          description="No catch handles this error. Look at the variables, then Continue to let the run fail (or Stop)."
        />
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto" style={{ borderRight: `1px solid ${palette.border}` }}>
          <div className="sticky top-0 z-10 px-3 py-1" style={{ background: palette.surface, fontSize: 11, fontWeight: 600, color: palette.textSubtle }}>
            VARIABLES
          </div>
          <VariablesView state={debugState} />
        </div>
        <div className="min-w-0 flex-1 overflow-auto">
          <div className="sticky top-0 z-10 px-3 py-1" style={{ background: palette.surface, fontSize: 11, fontWeight: 600, color: palette.textSubtle }}>
            LOG
          </div>
          <LogView logs={logs} />
        </div>
      </div>
    </div>
  );
}
