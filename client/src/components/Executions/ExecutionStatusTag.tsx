import { Tag } from 'antd';
import { CheckCircleFilled, ClockCircleOutlined, CloseCircleFilled, LoadingOutlined, PauseCircleOutlined, StopOutlined } from '@ant-design/icons';
import type { ExecutionDto } from '@botream/shared';
import { t } from '@/i18n';

export const EXECUTION_STATUS_VIEW: Record<ExecutionDto['status'], { color: string; icon: React.ReactNode; label: string }> = {
  Pending: { color: 'default', icon: <ClockCircleOutlined />, label: t('Waiting') },
  Running: { color: 'processing', icon: <LoadingOutlined />, label: t('Running') },
  Completed: { color: 'success', icon: <CheckCircleFilled />, label: t('Completed') },
  Failed: { color: 'error', icon: <CloseCircleFilled />, label: t('Failed') },
  Cancelled: { color: 'warning', icon: <StopOutlined />, label: t('Stopped') },
};

const PAUSED_VIEW = { color: 'gold', icon: <PauseCircleOutlined />, label: t('Paused') };

/** The status; a running execution that waits to be resumed shows Paused. */
export function ExecutionStatusTag({ status, paused = false }: { status: ExecutionDto['status']; paused?: boolean }) {
  const view = paused && status === 'Running' ? PAUSED_VIEW : EXECUTION_STATUS_VIEW[status];
  return (
    <Tag color={view.color} icon={view.icon} bordered={false} style={{ marginInlineEnd: 0 }}>
      {view.label}
    </Tag>
  );
}
