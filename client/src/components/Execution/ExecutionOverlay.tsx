import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Spin } from 'antd';
import { LoadingOutlined, StopOutlined } from '@ant-design/icons';
import type { ExecutionDto } from '@task1/shared';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

function formatValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Seconds since the execution started (or was created, while waiting for the agent). */
function useElapsed(execution: ExecutionDto | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!execution) return '';
  return formatDuration(Math.max(0, now - new Date(execution.startedAt ?? execution.createdAt).getTime()));
}

interface ExecutionOverlayProps {
  executionId: string | null;
  onClose: () => void;
}

/**
 * While a task runs: the page is blurred and a small card in the middle says so, with a Cancel
 * button that stops the task on the agent. When it finishes the card closes and the result is
 * shown as a notification (details stay on the agent's progress window and in the logs).
 */
export function ExecutionOverlay({ executionId, onClose }: ExecutionOverlayProps) {
  const { notification, message } = App.useApp();
  const { execution, finished } = useExecutionMonitor(executionId);
  const { cancel } = useExecutionMutations();
  const elapsed = useElapsed(execution);
  const reported = useRef<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!execution || !finished || reported.current === execution.id) return;
    reported.current = execution.id;
    const duration = execution.durationMs === null ? '' : ` in ${formatDuration(execution.durationMs)}`;
    if (execution.status === 'Completed') {
      const outputs = Object.entries(execution.outputs ?? {});
      notification.success({
        message: `${execution.taskName} completed${duration}`,
        description:
          outputs.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              {outputs.map(([name, value]) => (
                <span key={name}>
                  <span style={{ color: palette.textMuted }}>{name}:</span> <code>{formatValue(value)}</code>
                </span>
              ))}
            </div>
          ) : undefined,
        placement: 'bottomRight',
      });
    } else if (execution.status === 'Cancelled') {
      message.warning(`${execution.taskName} was stopped`);
    } else {
      notification.error({
        message: `${execution.taskName} failed${duration}`,
        description: execution.errorMessage,
        placement: 'bottomRight',
        duration: 0,
      });
    }
    onClose();
  }, [execution, finished, notification, message, onClose]);

  if (!executionId || finished) return null;

  const requestCancel = async () => {
    try {
      await cancel.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not stop the task'));
    }
  };

  const waiting = !execution || execution.status === 'Pending';
  return (
    <div
      role="alertdialog"
      aria-live="polite"
      aria-label="Task is running"
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 1100, background: 'rgba(247, 248, 250, 0.55)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
    >
      <div
        className="flex w-80 flex-col items-center gap-3 rounded-2xl px-8 py-7 text-center"
        style={{ background: palette.surface, border: `1px solid ${palette.border}`, boxShadow: '0 20px 45px rgba(17, 24, 39, 0.12)' }}
      >
        <Spin indicator={<LoadingOutlined style={{ fontSize: 30, color: palette.primary }} spin />} />
        <div>
          <div style={{ fontWeight: 650, fontSize: 16, color: palette.textStrong }}>
            {waiting ? 'Starting the task…' : `Running ${execution.taskName}`}
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 4 }}>
            {execution ? `on ${execution.agentName}` : 'Contacting the agent'}
            {elapsed && ` · ${elapsed}`}
          </div>
        </div>
        <Button danger icon={<StopOutlined />} loading={cancel.isPending} onClick={() => void requestCancel()} className="mt-1">
          Cancel
        </Button>
        <Button
          type="link"
          size="small"
          onClick={() => {
            onClose();
            navigate(`/executions/${executionId}`);
          }}
        >
          Watch the live log
        </Button>
      </div>
    </div>
  );
}
