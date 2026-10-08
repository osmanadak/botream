import { useNavigate } from 'react-router-dom';
import { App, Button, Spin } from 'antd';
import { CaretRightOutlined, LoadingOutlined, PauseCircleOutlined, StopOutlined } from '@ant-design/icons';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { useElapsed, useFinishedNotice } from './executionNotices';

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
  const { message } = App.useApp();
  const { execution, finished } = useExecutionMonitor(executionId);
  const { cancel, resume } = useExecutionMutations();
  const elapsed = useElapsed(execution);
  const navigate = useNavigate();
  useFinishedNotice(execution, finished, onClose);

  if (!executionId || finished) return null;

  const requestCancel = async () => {
    try {
      await cancel.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not stop the task')));
    }
  };

  const requestResume = async () => {
    try {
      await resume.mutateAsync(executionId);
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not resume the task')));
    }
  };

  const waiting = !execution || execution.status === 'Pending';
  const paused = execution?.paused === true;
  return (
    <div
      role="alertdialog"
      aria-live="polite"
      aria-label={t('Task is running')}
      className="fixed inset-0 flex items-center justify-center"
      style={{ zIndex: 1100, background: 'rgba(247, 248, 250, 0.55)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
    >
      <div
        className="flex w-80 flex-col items-center gap-3 rounded-2xl px-8 py-7 text-center"
        style={{ background: palette.surface, border: `1px solid ${palette.border}`, boxShadow: '0 20px 45px rgba(17, 24, 39, 0.12)' }}
      >
        {paused ? (
          <PauseCircleOutlined style={{ fontSize: 30, color: '#d97706' }} />
        ) : (
          <Spin indicator={<LoadingOutlined style={{ fontSize: 30, color: palette.primary }} spin />} />
        )}
        <div>
          <div style={{ fontWeight: 650, fontSize: 16, color: palette.textStrong }}>
            {waiting
              ? t('Starting the task…')
              : paused
                ? t('{task} is paused', { task: execution.taskName })
                : t('Running {task}', { task: execution.taskName })}
          </div>
          {paused && execution.pauseMessage && <div style={{ color: palette.text, fontSize: 13, marginTop: 6, whiteSpace: 'pre-wrap' }}>{execution.pauseMessage}</div>}
          <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 4 }}>
            {execution ? t('on {agent}', { agent: execution.agentName }) : t('Contacting the agent')}
            {elapsed && ` · ${elapsed}`}
          </div>
        </div>
        <div className="mt-1 flex gap-2">
          {paused && (
            <Button type="primary" icon={<CaretRightOutlined />} loading={resume.isPending} onClick={() => void requestResume()}>
              {t('Resume')}
            </Button>
          )}
          <Button danger icon={<StopOutlined />} loading={cancel.isPending} onClick={() => void requestCancel()}>
            {t('Cancel')}
          </Button>
        </div>
        <Button
          type="link"
          size="small"
          onClick={() => {
            onClose();
            navigate(`/executions/${executionId}`);
          }}
        >
          {t('Watch the live log')}
        </Button>
      </div>
    </div>
  );
}
