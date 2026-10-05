import { Alert, Button, Collapse, Image, Spin, Tag, Tooltip } from 'antd';
import { BulbOutlined, PictureOutlined } from '@ant-design/icons';
import { isCommandName, type ExecutionDto, type FailureAnalysis } from '@task1/shared';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { VariablesTree } from '@/components/Execution/VariablesTree';
import { useAnalyzeFailure, useExecutionFailure } from '@/hooks/useExecutions';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

/**
 * Why a run failed: the error with the failing line and command, the screen as the robot saw
 * it at that moment and the task's variables. Older agents send only the message. The AI model
 * can explain the failure (Settings → AI); its answer is kept with the details.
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
      {execution.status === 'Failed' && <FailureAnalysisCard executionId={execution.id} stored={details?.analysis ?? null} />}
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

function FailureAnalysisCard({ executionId, stored }: { executionId: string; stored: FailureAnalysis | null }) {
  const analyze = useAnalyzeFailure(executionId);
  const analysis = analyze.data ?? stored;
  return (
    <div className="flex flex-col gap-2 rounded-lg px-3 py-2.5" style={{ border: `1px solid ${palette.border}`, background: '#fafafa' }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span style={{ color: palette.textStrong, fontWeight: 600, fontSize: 13 }}>
          <BulbOutlined /> AI failure analysis
        </span>
        <Button size="small" loading={analyze.isPending} onClick={() => analyze.mutate()}>
          {analysis ? 'Analyze again' : 'Analyze with AI'}
        </Button>
      </div>
      {analyze.isError && <Alert type="warning" showIcon message={getErrorMessage(analyze.error, 'The analysis failed')} />}
      {analysis ? (
        <>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: palette.textStrong, lineHeight: 1.6 }}>{analysis.analysis}</div>
          <span style={{ color: palette.textSubtle, fontSize: 11.5 }}>
            Written by {analysis.model} on {new Date(analysis.analyzedAt).toLocaleString()}. AI can be wrong: check before you act on it.
          </span>
        </>
      ) : (
        !analyze.isPending && (
          <span style={{ color: palette.textSubtle, fontSize: 12.5 }}>
            Explains what happened, the likely cause and how to fix it, from the error, the failing command, the log and the variables (passwords are left out).
          </span>
        )
      )}
    </div>
  );
}