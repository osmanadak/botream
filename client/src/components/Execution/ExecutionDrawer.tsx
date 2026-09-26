import { useEffect, useState } from 'react';
import { Alert, App, Button, Descriptions, Drawer, Empty, Tag } from 'antd';
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CloseCircleFilled,
  LoadingOutlined,
  StopOutlined,
} from '@ant-design/icons';
import { Virtuoso } from 'react-virtuoso';
import type { ExecutionDto, ExecutionLogDto } from '@task1/shared';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

const STATUS_VIEW: Record<ExecutionDto['status'], { color: string; icon: React.ReactNode; label: string }> = {
  Pending: { color: 'default', icon: <ClockCircleOutlined />, label: 'Waiting for agent' },
  Running: { color: 'processing', icon: <LoadingOutlined />, label: 'Running' },
  Completed: { color: 'success', icon: <CheckCircleFilled />, label: 'Completed' },
  Failed: { color: 'error', icon: <CloseCircleFilled />, label: 'Failed' },
  Cancelled: { color: 'warning', icon: <StopOutlined />, label: 'Cancelled' },
};

const LEVEL_COLORS: Record<ExecutionLogDto['level'], string> = {
  Debug: palette.textSubtle,
  Info: palette.text,
  Warning: palette.warning,
  Error: palette.danger,
};

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

/** Ticks every second while the execution runs so the elapsed time stays current. */
function useElapsed(execution: ExecutionDto | null, finished: boolean): number | null {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (finished) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [finished]);
  if (!execution) return null;
  if (execution.durationMs !== null) return execution.durationMs;
  return now - new Date(execution.startedAt ?? execution.createdAt).getTime();
}

function LogRow({ log }: { log: ExecutionLogDto }) {
  return (
    <div className="flex gap-3 px-4 py-1" style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12.5, lineHeight: '20px' }}>
      <span className="shrink-0" style={{ color: palette.textSubtle }}>
        {new Date(log.timestamp).toLocaleTimeString()}
      </span>
      <span className="w-10 shrink-0 text-right" style={{ color: palette.textSubtle }}>
        {log.lineNumber ?? ''}
      </span>
      <span className="min-w-0 whitespace-pre-wrap break-words" style={{ color: LEVEL_COLORS[log.level] }}>
        {log.message}
      </span>
    </div>
  );
}

interface ExecutionDrawerProps {
  executionId: string | null;
  onClose: () => void;
}

/** Live view of one execution: status, outputs or error, and the streamed log. */
export function ExecutionDrawer({ executionId, onClose }: ExecutionDrawerProps) {
  const { message } = App.useApp();
  const { execution, logs, finished } = useExecutionMonitor(executionId);
  const { cancel } = useExecutionMutations();
  const elapsed = useElapsed(execution, finished);
  const view = execution ? STATUS_VIEW[execution.status] : null;

  const requestCancel = async () => {
    if (!executionId) return;
    try {
      await cancel.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not cancel'));
    }
  };

  return (
    <Drawer
      open={executionId !== null}
      onClose={onClose}
      width={620}
      title={execution ? execution.taskName : 'Execution'}
      extra={
        execution && !finished ? (
          <Button danger icon={<StopOutlined />} loading={cancel.isPending} onClick={() => void requestCancel()}>
            Stop
          </Button>
        ) : null
      }
      styles={{ body: { padding: 0, display: 'flex', flexDirection: 'column' } }}
    >
      {execution && view && (
        <div className="px-5 pb-3 pt-4" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <Descriptions size="small" column={2} colon={false}>
            <Descriptions.Item label="Status">
              <Tag color={view.color} icon={view.icon} bordered={false}>
                {view.label}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="Duration">{elapsed === null ? '–' : formatDuration(elapsed)}</Descriptions.Item>
            <Descriptions.Item label="Agent">{execution.agentName}</Descriptions.Item>
            <Descriptions.Item label="Version">v{execution.versionNumber}</Descriptions.Item>
          </Descriptions>
          {execution.errorMessage && <Alert type="error" showIcon message={execution.errorMessage} className="mt-2" />}
          {execution.outputs && Object.keys(execution.outputs).length > 0 && (
            <Descriptions size="small" column={1} bordered labelStyle={{ width: 160 }} title={<span style={{ fontSize: 13 }}>Outputs</span>} className="mt-3">
              {Object.entries(execution.outputs).map(([name, value]) => (
                <Descriptions.Item key={name} label={name}>
                  <code style={{ fontSize: 12.5 }}>{typeof value === 'string' ? value : JSON.stringify(value)}</code>
                </Descriptions.Item>
              ))}
            </Descriptions>
          )}
        </div>
      )}
      <div className="min-h-0 flex-1 py-2" style={{ background: '#fbfbfc' }}>
        {logs.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={finished ? 'No log entries' : 'Waiting for log entries…'}
            className="pt-10"
          />
        ) : (
          <Virtuoso data={logs} followOutput="smooth" itemContent={(_, log) => <LogRow log={log} />} className="h-full" />
        )}
      </div>
    </Drawer>
  );
}
