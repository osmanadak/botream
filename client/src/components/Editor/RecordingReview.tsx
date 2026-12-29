import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Spin } from 'antd';
import { LoadingOutlined, RobotOutlined } from '@ant-design/icons';
import { collectVariables, serializeDsl, type Command, type RefineRecordingResponse } from '@botream/shared';
import { t } from '@/i18n';
import { aiService } from '@/services/aiService';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { DslDiffView } from './DslDiffView';

type ReviewStage = { name: 'summary' } | { name: 'refining'; started: number } | { name: 'compare'; result: RefineRecordingResponse } | { name: 'error'; message: string };

interface RecordingReviewProps {
  /** The commands the recording became (not inserted yet). */
  recorded: Command[];
  /** One line about what was recorded, e.g. "12 steps in 2 pages". */
  description: string;
  /** What the recording is for (the generator's prompt), so the model names steps and inputs. */
  goal?: string;
  /** Start refining at once (the AI generator's exploration), instead of offering it. */
  refineAtOnce?: boolean;
  onInsertRecorded: () => void;
  onInsertRefined: (code: string) => void;
  /** Wider modal while the comparison is shown. */
  onComparing?: (comparing: boolean) => void;
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return <>{t('{seconds} s', { seconds: Math.round((now - since) / 1000) })}</>;
}

/**
 * What to do with a finished recording: insert the commands as recorded, or let the AI model
 * clean them up first (steps, variables, loops, waits; elements stay exactly as recorded) and
 * compare both versions side by side before choosing.
 */
export function RecordingReview({ recorded, description, goal, refineAtOnce, onInsertRecorded, onInsertRefined, onComparing }: RecordingReviewProps) {
  const [stage, setStage] = useState<ReviewStage>({ name: 'summary' });
  const abort = useRef<AbortController | null>(null);
  const recordedCode = serializeDsl(recorded);

  const refine = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setStage({ name: 'refining', started: Date.now() });
    try {
      const existingVariables = collectVariables(useEditorStore.getState().commands).map((variable) => variable.name);
      const result = await aiService.refineRecording({ code: recordedCode, ...(goal ? { goal } : {}), existingVariables }, controller.signal);
      if (controller.signal.aborted) return;
      setStage({ name: 'compare', result });
      onComparing?.(true);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStage({ name: 'error', message: getErrorMessage(error, t('The AI model could not refine the recording')) });
    }
  };

  useEffect(() => {
    if (refineAtOnce) void refine();
    return () => abort.current?.abort();
    // Refine once when shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insertRecorded = (
    <Button onClick={onInsertRecorded} disabled={recorded.length === 0}>
      {t('Insert as recorded')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-3">
      {stage.name === 'summary' && (
        <>
          <div style={{ color: palette.textStrong, fontWeight: 600 }}>{description}</div>
          <div style={{ color: palette.textMuted, fontSize: 13 }}>
            {t(
              'Insert the {count} commands as they were recorded, or let AI turn them into a clean task first: steps with names, typed values as inputs, repeated steps as a loop, waits after page changes. Elements stay exactly as recorded, and you compare both versions before choosing.',
              { count: recorded.length },
            )}
          </div>
          <div className="flex justify-end gap-2">
            {insertRecorded}
            <Button type="primary" icon={<RobotOutlined />} disabled={recorded.length === 0} onClick={() => void refine()}>
              {t('Improve with AI')}
            </Button>
          </div>
        </>
      )}
      {stage.name === 'refining' && (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <Spin indicator={<LoadingOutlined style={{ fontSize: 26 }} spin />} />
          <div style={{ color: palette.textStrong, fontWeight: 600 }}>
            {t('The AI model is refining {count} commands…', { count: recorded.length })} <Elapsed since={stage.started} />
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                abort.current?.abort();
                setStage({ name: 'summary' });
              }}
            >
              {t('Cancel')}
            </Button>
            {insertRecorded}
          </div>
        </div>
      )}
      {stage.name === 'error' && (
        <>
          <Alert type="warning" showIcon message={stage.message} />
          <div className="flex justify-end gap-2">
            {insertRecorded}
            <Button onClick={() => void refine()}>{t('Try again')}</Button>
          </div>
        </>
      )}
      {stage.name === 'compare' && (
        <>
          <div className="flex justify-between" style={{ color: palette.textMuted, fontSize: 12.5 }}>
            <span>{t('As recorded')}</span>
            <span>{t('Refined by {model}', { model: stage.result.model })}</span>
          </div>
          <DslDiffView original={recordedCode} modified={stage.result.code} height="52vh" />
          {stage.result.changes.length > 0 && (
            <ul className="m-0 pl-5" style={{ color: palette.textMuted, fontSize: 13 }}>
              {stage.result.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
          {stage.result.problems.length > 0 && (
            <Alert
              type="warning"
              showIcon
              message={t('The refined version cannot be used as it is')}
              description={
                <ul className="m-0 pl-4">
                  {stage.result.problems.slice(0, 8).map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              }
            />
          )}
          <div className="flex justify-end gap-2">
            <Button onClick={() => void refine()}>{t('Refine again')}</Button>
            {insertRecorded}
            <Button type="primary" disabled={stage.result.problems.length > 0} onClick={() => onInsertRefined(stage.result.code)}>
              {t('Use the AI version')}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
