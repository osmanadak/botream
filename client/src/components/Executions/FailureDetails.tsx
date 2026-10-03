import { Alert, Collapse, Image, Spin, Tag, Tooltip } from 'antd';
import { PictureOutlined } from '@ant-design/icons';
import { isCommandName, type ExecutionDto } from '@task1/shared';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { VariablesTree } from '@/components/Execution/VariablesTree';
import { useExecutionFailure } from '@/hooks/useExecutions';
import { palette } from '@/theme/themeConfig';

/**
 * Why a run failed: the error with the failing line and command, the screen as the robot saw
 * it at that moment and the task's variables. Older agents send only the message.
 */
export function FailureDetails({ execution }: { execution: ExecutionDto }) {
  const { details, isLoading, screenshotUrl } = useExecutionFailure(execution.id, execution.hasFailureDetails);
  if (!execution.errorMessage) return null;

  const where = details && (details.line !== null || details.commandType || details.errorType) && (
    <span className="inline-flex flex-wrap items-center gap-1" style={{ color: palette.textMuted, fontSize: 13 }}>
      {details.line !== null && <>Line {details.line}</>}
      {details.commandType && (
        <>
          {details.line !== null && ' · '}
          <Tag style={{ marginInlineEnd: 0 }}>{isCommandName(details.commandType) ? commandLabel(details.commandType) : details.commandType}</Tag>
        </>
      )}
      {details.errorType && (
        <Tooltip
          title={
            details.errorType === 'Business'
              ? 'A rule of the process was broken (thrown by the task): fix the data or the process, a retry would not help'
              : 'The application, the network or the machine failed: a retry may work'
          }
        >
          <Tag color={details.errorType === 'Business' ? 'gold' : 'volcano'} style={{ marginInlineEnd: 0 }}>
            {details.errorType === 'Business' ? 'Business rule' : 'System error'}
          </Tag>
        </Tooltip>
      )}
    </span>
  );

  return (
    <div className="mt-3 flex flex-col gap-3">
      <Alert type="error" showIcon message={execution.errorMessage} description={where || undefined} />
      {execution.hasFailureDetails && isLoading && <Spin size="small" />}
      {details && (
        <div className="flex flex-wrap gap-4">
          {details.screenshot && (
            <div className="flex flex-col gap-1" style={{ flex: '1 1 360px', maxWidth: 720 }}>
              <span style={{ color: palette.textMuted, fontSize: 12.5 }}>
                <PictureOutlined /> Screen when the task failed
              </span>
              {screenshotUrl ? (
                <Image
                  src={screenshotUrl}
                  alt="Screen when the task failed"
                  width="100%"
                  style={{ border: `1px solid ${palette.border}`, borderRadius: 8, background: '#fff' }}
                  preview={{ mask: 'View full size' }}
                />
              ) : (
                <div className="flex items-center justify-center" style={{ height: 180, border: `1px dashed ${palette.border}`, borderRadius: 8 }}>
                  <Spin size="small" />
                </div>
              )}
            </div>
          )}
          {details.variables && (
            <div style={{ flex: '1 1 320px', minWidth: 0 }}>
              <Collapse
                size="small"
                defaultActiveKey={details.screenshot ? [] : ['variables']}
                items={[
                  {
                    key: 'variables',
                    label: `Variables at the failure (${Object.keys(details.variables).length})`,
                    children: <VariablesTree variables={details.variables} emptyText="The task had no variables yet" />,
                  },
                ]}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
