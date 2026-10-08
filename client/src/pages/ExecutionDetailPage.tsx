import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert, App, Button, Card, Descriptions, Result, Spin, Tooltip } from 'antd';
import { ArrowLeftOutlined, CaretRightOutlined, ClockCircleOutlined, NotificationOutlined, PauseOutlined, StopOutlined } from '@ant-design/icons';
import type { ExecutionDto } from '@task1/shared';
import { ExecutionStatusTag } from '@/components/Executions/ExecutionStatusTag';
import { FailureDetails } from '@/components/Executions/FailureDetails';
import { LogViewer } from '@/components/Executions/LogViewer';
import { useExecutionMonitor, useExecutionMutations } from '@/hooks/useExecutions';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatDuration, versionLabel } from '@/utils/format';

function formatValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function ValueList({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values);
  if (entries.length === 0) return <span style={{ color: palette.textSubtle }}>{t('None')}</span>;
  return (
    <div className="flex flex-col gap-0.5">
      {entries.map(([name, value]) => (
        <span key={name} className="truncate">
          <span style={{ color: palette.textMuted }}>{name}:</span> <code style={{ fontSize: 12.5 }}>{formatValue(value)}</code>
        </span>
      ))}
    </div>
  );
}

/** Live duration while running, the stored one afterwards. */
function useDuration(execution: ExecutionDto | null, finished: boolean): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (finished) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [finished]);
  if (!execution) return '–';
  if (execution.durationMs !== null) return formatDuration(execution.durationMs);
  if (!execution.startedAt) return t('Not started');
  return formatDuration(now - new Date(execution.startedAt).getTime());
}

export default function ExecutionDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const canEditTasks = useAuthStore((state) => state.hasRole('Admin', 'Developer'));
  const { execution, logs, finished, notFound } = useExecutionMonitor(id);
  const { cancel, pause, resume } = useExecutionMutations();
  const duration = useDuration(execution, finished);

  if (notFound) {
    return <Result status="404" title={t('Execution not found')} extra={<Button onClick={() => navigate('/executions')}>{t('Back to executions')}</Button>} />;
  }
  if (!execution) {
    return (
      <div className="flex justify-center py-20">
        <Spin size="large" />
      </div>
    );
  }

  const stop = async () => {
    try {
      await cancel.mutateAsync(execution.id);
      message.info(t('Stopping the task…'));
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not stop the task')));
    }
  };

  const togglePause = async () => {
    try {
      if (execution.paused) await resume.mutateAsync(execution.id);
      else await pause.mutateAsync(execution.id);
    } catch (error) {
      message.error(getErrorMessage(error, execution.paused ? t('Could not resume the task') : t('Could not pause the task')));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Tooltip title={t('Back to executions')}>
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/executions')} aria-label={t('Back to executions')} />
        </Tooltip>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span style={{ fontSize: 20, fontWeight: 650, color: palette.textStrong }}>
              {canEditTasks ? <Link to={`/tasks/${execution.taskId}`} style={{ color: 'inherit' }}>{execution.taskName}</Link> : execution.taskName}
            </span>
            <ExecutionStatusTag status={execution.status} paused={execution.paused} />
          </div>
          <div style={{ color: palette.textMuted, fontSize: 13 }}>
            {t('Execution #{id}', { id: execution.id })} · {versionLabel(execution)}
          </div>
        </div>
        {!finished && (
          <div className="ml-auto flex gap-2">
            {execution.status === 'Running' && (
              <Button
                icon={execution.paused ? <CaretRightOutlined /> : <PauseOutlined />}
                type={execution.paused ? 'primary' : 'default'}
                loading={pause.isPending || resume.isPending}
                onClick={() => void togglePause()}
              >
                {execution.paused ? t('Resume') : t('Pause')}
              </Button>
            )}
            <Button danger icon={<StopOutlined />} loading={cancel.isPending} onClick={() => void stop()}>
              {t('Stop')}
            </Button>
          </div>
        )}
      </div>

      {execution.paused && !finished && (
        <Alert
          type="warning"
          showIcon
          message={t('The run is paused')}
          description={
            <>
              {execution.pauseMessage && <div style={{ whiteSpace: 'pre-wrap' }}>{execution.pauseMessage}</div>}
              <div style={{ color: palette.textMuted }}>{t('It goes on when you click Resume here or Run in the progress window on {agent}.', { agent: execution.agentName })}</div>
            </>
          }
        />
      )}

      <Card styles={{ body: { padding: '14px 20px' } }}>
        <Descriptions size="small" column={{ xs: 1, md: 2, xl: 4 }} colon={false}>
          <Descriptions.Item label={t('Agent')}>{execution.agentName}</Descriptions.Item>
          <Descriptions.Item label={t('Started')}>{execution.startedAt ? formatDateTime(execution.startedAt) : t('Waiting for the agent')}</Descriptions.Item>
          <Descriptions.Item label={t('Duration')}>{duration}</Descriptions.Item>
          <Descriptions.Item label={t('Started by')}>
            {execution.scheduleName ? (
              <span>
                <ClockCircleOutlined style={{ color: palette.textSubtle }} /> {execution.scheduleName}
              </span>
            ) : execution.triggerName ? (
              <span>
                <NotificationOutlined style={{ color: palette.textSubtle }} /> {execution.triggerName}
              </span>
            ) : (
              execution.triggeredBy ?? '–'
            )}
          </Descriptions.Item>
          <Descriptions.Item label={t('Inputs')}>
            <ValueList values={execution.inputs} />
          </Descriptions.Item>
          {execution.outputs && (
            <Descriptions.Item label={t('Outputs')}>
              <ValueList values={execution.outputs} />
            </Descriptions.Item>
          )}
        </Descriptions>
        <FailureDetails execution={execution} />
      </Card>

      <Card className="flex flex-col" style={{ height: 'calc(100vh - 300px)', minHeight: 420 }} styles={{ body: { padding: 0, flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' } }}>
        <LogViewer logs={logs} live={!finished} />
      </Card>
    </div>
  );
}
