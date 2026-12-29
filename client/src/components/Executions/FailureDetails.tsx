import { Alert, Button, Collapse, Image, Spin, Tag, Tooltip } from 'antd';
import { BulbOutlined, PictureOutlined } from '@ant-design/icons';
import { isCommandName, type ExecutionDto, type FailureAnalysis } from '@botream/shared';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { VariablesTree } from '@/components/Execution/VariablesTree';
import { useAnalyzeFailure, useExecutionFailure } from '@/hooks/useExecutions';
import { getLocale, t } from '@/i18n';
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
      {details.line !== null && <>{t('Line {line}', { line: details.line })}</>}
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
              ? t('A rule of the process was broken (thrown by the task): fix the data or the process, a retry would not help')
              : t('The application, the network or the machine failed: a retry may work')
          }
        >
          <Tag color={details.errorType === 'Business' ? 'gold' : 'volcano'} style={{ marginInlineEnd: 0 }}>
            {details.errorType === 'Business' ? t('Business rule') : t('System error')}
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
                <PictureOutlined /> {t('Screen when the task failed')}
              </span>
              {screenshotUrl ? (
                <Image
                  src={screenshotUrl}
                  alt={t('Screen when the task failed')}
                  width="100%"
                  style={{ border: `1px solid ${palette.border}`, borderRadius: 8, background: '#fff' }}
                  preview={{ mask: t('View full size') }}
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
                    label: t('Variables at the failure ({count})', { count: Object.keys(details.variables).length }),
                    children: <VariablesTree variables={details.variables} emptyText={t('The task had no variables yet')} />,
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
          <BulbOutlined /> {t('AI failure analysis')}
        </span>
        <Button size="small" loading={analyze.isPending} onClick={() => analyze.mutate()}>
          {analysis ? t('Analyze again') : t('Analyze with AI')}
        </Button>
      </div>
      {analyze.isError && <Alert type="warning" showIcon message={getErrorMessage(analyze.error, t('The analysis failed'))} />}
      {analysis ? (
        <>
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: palette.textStrong, lineHeight: 1.6 }}>{analysis.analysis}</div>
          <span style={{ color: palette.textSubtle, fontSize: 11.5 }}>
            {t('Written by {model} on {date}. AI can be wrong: check before you act on it.', {
              model: analysis.model,
              date: new Date(analysis.analyzedAt).toLocaleString(getLocale()),
            })}
          </span>
        </>
      ) : (
        !analyze.isPending && (
          <span style={{ color: palette.textSubtle, fontSize: 12.5 }}>
            {t('Explains what happened, the likely cause and how to fix it, from the error, the failing command, the log and the variables (passwords are left out).')}
          </span>
        )
      )}
    </div>
  );
}