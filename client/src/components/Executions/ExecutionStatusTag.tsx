import { Tag } from 'antd';
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, LoadingOutlined, PauseCircleOutlined, StopOutlined } from '@ant-design/icons';
import type { ExecutionDto } from '@task1/shared';

export const EXECUTION_STATUS_VIEW: Record<ExecutionDto['status'], { color: string; icon: React.ReactNode; label: string }> = {
  Pending: { color: 'default', icon: <ClockCircleOutlined />, label: 'Waiting' },
  Running: { color: 'processing', icon: <LoadingOutlined />, label: 'Running' },
  Completed: { color: 'success', icon: <CheckCircleFilled />, label: 'Completed' },
  Failed: { color: 'error', icon: <CloseCircleFilled />, label: 'Failed' },
  Cancelled: { color: 'warning', icon: <StopOutlined />, label: 'Stopped' },
};

const PAUSED_VIEW = { color: 'gold', icon: <PauseCircleOutlined />, label: 'Paused' };

/** The status; a running execution that waits to be resumed shows Paused. */
export function ExecutionStatusTag({ status, paused = false }: { status: ExecutionDto['status']; paused?: boolean }) {
  const view = paused && status === 'Running' ? PAUSED_VIEW : EXECUTION_STATUS_VIEW[status];
  return (
    <Tag color={view.color} icon={view.icon} bordered={false} style={{ marginInlineEnd: 0 }}>
      {view.label}
    </Tag>
  );
}
