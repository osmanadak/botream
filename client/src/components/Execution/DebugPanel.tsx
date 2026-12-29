import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, App, Button, Space, Spin, Tag, Tooltip } from 'antd';
import {
  ArrowDownOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  BugOutlined,
  CaretRightOutlined,
  LoadingOutlined,
  PauseOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import { findNode, isCommandName, type DebugAction, type DebugState, type ExecutionLogDto } from '@botream/shared';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { debugService } from '@/services/debugService';
import { useDebugStore } from '@/store/debugStore';
import { useEditorStore } from '@/store/editorStore';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { useElapsed, useFinishedNotice } from './executionNotices';
import { runSelectionNow } from './runNow';
import { MONOSPACE, VariablesTree } from './VariablesTree';

/** Log lines kept in the panel (the full log stays on the execution page). */
const LOG_TAIL = 300;

const REASONS: Record<NonNullable<DebugState['reason']>, string> = {
  breakpoint: t('Breakpoint'),
  step: t('Step'),
  pause: t('Paused'),
  error: t('Error'),
};

const LEVEL_COLORS: Record<ExecutionLogDto['level'], string> = {
  Debug: palette.textSubtle,
  Info: palette.text,
  Warning: palette.warning,
  Error: palette.danger,
};

// ─── Variables ─────────────────────────────────────────────────────────

function VariablesView({ state }: { state: DebugState | null }) {
  if (!state) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center" style={{ color: palette.textSubtle, fontSize: 13 }}>
        {t('Variables are shown when the run stops at a breakpoint, a step or an error.')}
      </div>
    );
  }
  return <VariablesTree variables={state.variables ?? {}} />;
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
          <span style={{ color: palette.textSubtle, flexShrink: 0 }}>{new Date(log.timestamp).toLocaleTimeString(getLocale())}</span>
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
  const { message, notification } = App.useApp();
  const { execution, logs, finished, debugState } = useExecutionMonitor(executionId);
  const { cancel } = useExecutionMutations();
  const setPaused = useDebugStore((state) => state.setPaused);
  const [sending, setSending] = useState(false);
  const elapsed = useElapsed(execution);
  const commandId = debugState?.commandId;
  const hasSelection = useEditorStore((state) => state.selectedIds.length > 0);

  const finish = useCallback(() => {
    useDebugStore.getState().endSession();
    onClose();
  }, [onClose]);
  const breakpointCount = useDebugStore((state) => (state.session ? (state.breakpoints[state.session.taskId]?.length ?? 0) : 0));

  // A run that ended without ever stopping, though breakpoints were set, says why that can happen.
  const stoppedOnce = useRef(false);
  useEffect(() => {
    if (debugState) stoppedOnce.current = true;
  }, [debugState]);
  const explained = useRef(false);
  useEffect(() => {
    if (!finished || execution?.status !== 'Completed' || stoppedOnce.current || explained.current || breakpointCount === 0) return;
    explained.current = true;
    notification.info({
      message: t('The run ended without reaching a breakpoint'),
      description: t(
        'Breakpoints stop only on commands that run: not in an if or else section whose condition was false, a loop that had no rounds, a catch when nothing failed, a disabled block or a task called with runtask (open that task and debug it on its own).',
      ),
      placement: 'bottomRight',
      duration: 10,
    });
  }, [finished, execution?.status, breakpointCount, notification]);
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
      if (!reply.ok) message.warning(reply.message ?? t('The debugger did not accept the command'));
    },
    [executionId, message],
  );
  const stop = useCallback(async () => {
    try {
      await cancel.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not stop the task')));
    }
  }, [cancel, executionId, message]);

  const runNow = useCallback(async () => {
    setSending(true);
    const outcome = await runSelectionNow();
    setSending(false);
    if (outcome.ok) message.success(
        outcome.count === 1
          ? t('Ran 1 block; the run is still stopped')
          : t('Ran {count} blocks; the run is still stopped', { count: outcome.count }),
      );
    else message.warning(outcome.message);
  }, [message]);

  // Visual Studio / VS Code keys. They work everywhere on the page, including the code editor.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && event.shiftKey) {
        if (!paused) return;
        event.preventDefault();
        void runNow();
        return;
      }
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
  }, [paused, run, stop, runNow]);

  const starting = !execution || execution.status === 'Pending';
  const location = debugState
    ? [
        debugState.line ? t('line {line}', { line: debugState.line }) : null,
        debugState.commandType && isCommandName(debugState.commandType) ? commandLabel(debugState.commandType) : debugState.commandType,
      ].filter(Boolean).join(' · ')
    : '';

  return (
    <div className="flex h-full flex-col" style={{ background: palette.surface, borderTop: `1px solid ${palette.border}` }}>
      <div className="flex h-10 shrink-0 items-center gap-3 px-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
        <span className="inline-flex items-center gap-1.5" style={{ fontSize: 12, fontWeight: 600, letterSpacing: '0.05em', color: palette.textSubtle }}>
          <BugOutlined /> {t('Debug').toLocaleUpperCase(getLocale())}
        </span>
        <Space size={2}>
          <ToolButton title={t('Continue')} shortcut="F5" icon={<CaretRightOutlined />} onClick={() => void run('continue')} disabled={!paused || sending} />
          <ToolButton title={t('Pause')} shortcut="F6" icon={<PauseOutlined />} onClick={() => void run('pause')} disabled={paused || starting || sending} />
          <ToolButton title={t('Step over')} shortcut="F10" icon={<ArrowRightOutlined />} onClick={() => void run('stepOver')} disabled={!paused || sending} />
          <ToolButton title={t('Step into')} shortcut="F11" icon={<ArrowDownOutlined />} onClick={() => void run('stepInto')} disabled={!paused || sending} />
          <ToolButton title={t('Step out')} shortcut="Shift+F11" icon={<ArrowUpOutlined />} onClick={() => void run('stepOut')} disabled={!paused || sending} />
          <ToolButton title={t('Stop')} shortcut="Shift+F5" icon={<StopOutlined />} onClick={() => void stop()} disabled={cancel.isPending} danger />
        </Space>
        <Tooltip title={t('Runs the selected blocks, as they are now, in the stopped run (with its browsers and variables); the run stays stopped. {shortcut}', { shortcut: 'Ctrl+Shift+Enter' })}>
          <Button size="small" icon={<ThunderboltOutlined />} onClick={() => void runNow()} disabled={!paused || sending || !hasSelection}>
            {t('Run selected now')}
          </Button>
        </Tooltip>
        <div className="flex min-w-0 items-center gap-2" style={{ fontSize: 13 }}>
          {starting ? (
            <span style={{ color: palette.textMuted }}>
              <Spin indicator={<LoadingOutlined spin />} size="small" /> {t('Starting on the agent…')}
            </span>
          ) : paused ? (
            <>
              <Tag color={debugState.reason === 'error' ? 'error' : 'warning'} bordered={false} style={{ marginInlineEnd: 0 }}>
                {debugState.reason ? REASONS[debugState.reason] : t('Paused')}
              </Tag>
              <span className="truncate" style={{ color: palette.text }}>
                {location ? t('Stopped before {location}', { location }) : t('Stopped before the next command')}
              </span>
            </>
          ) : (
            <span style={{ color: palette.textMuted }}>
              <Spin indicator={<LoadingOutlined spin />} size="small" /> {t('Running on {agent}…', { agent: execution.agentName })}
              {' · '}
              {breakpointCount === 0
                ? t('no breakpoints: press Pause (F6) to stop')
                : breakpointCount === 1
                  ? t('stops at 1 breakpoint')
                  : t('stops at {count} breakpoints', { count: breakpointCount })}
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
          description={t('No catch handles this error. Look at the variables, then Continue to let the run fail (or Stop).')}
        />
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto" style={{ borderRight: `1px solid ${palette.border}` }}>
          <div className="sticky top-0 z-10 px-3 py-1" style={{ background: palette.surface, fontSize: 11, fontWeight: 600, color: palette.textSubtle }}>
            {t('Variables').toLocaleUpperCase(getLocale())}
          </div>
          <VariablesView state={debugState} />
        </div>
        <div className="min-w-0 flex-1 overflow-auto">
          <div className="sticky top-0 z-10 px-3 py-1" style={{ background: palette.surface, fontSize: 11, fontWeight: 600, color: palette.textSubtle }}>
            {t('Log').toLocaleUpperCase(getLocale())}
          </div>
          <LogView logs={logs} />
        </div>
      </div>
    </div>
  );
}
