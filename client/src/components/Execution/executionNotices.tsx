import { useEffect, useRef, useState } from 'react';
import { App } from 'antd';
import type { ExecutionDto } from '@botream/shared';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';

export function formatDuration(ms: number): string {
  if (ms < 1000) return t('{ms} ms', { ms });
  const seconds = ms / 1000;
  return seconds < 60
    ? t('{seconds} s', { seconds: seconds.toLocaleString(getLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
    : t('{minutes} min {seconds} s', { minutes: Math.floor(seconds / 60), seconds: Math.round(seconds % 60) });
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
    const duration = execution.durationMs === null ? null : formatDuration(execution.durationMs);
    if (execution.status === 'Completed') {
      const outputs = Object.entries(execution.outputs ?? {});
      notification.success({
        message: duration
          ? t('{task} completed in {duration}', { task: execution.taskName, duration })
          : t('{task} completed', { task: execution.taskName }),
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
      message.warning(t('{task} was stopped', { task: execution.taskName }));
    } else {
      notification.error({
        message: duration
          ? t('{task} failed in {duration}', { task: execution.taskName, duration })
          : t('{task} failed', { task: execution.taskName }),
        description: execution.errorMessage,
        placement: 'bottomRight',
        duration: 0,
      });
    }
    onDone();
  }, [execution, finished, notification, message, onDone]);
}
