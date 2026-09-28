import { useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import type { ExecutionDto } from '@task1/shared';
import { palette } from '@/theme/themeConfig';

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

function formatValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Seconds since the execution started (or was created, while waiting for the agent). */
export function useElapsed(execution: ExecutionDto | null): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!execution) return '';
  return formatDuration(Math.max(0, now - new Date(execution.startedAt ?? execution.createdAt).getTime()));
}

/** When the execution finishes: the result as a notification (once), then onDone. */
export function useFinishedNotice(execution: ExecutionDto | null, finished: boolean, onDone: () => void): void {
  const { notification, message } = App.useApp();
  const reported = useRef<string | null>(null);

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
    onDone();
  }, [execution, finished, notification, message, onDone]);
}
