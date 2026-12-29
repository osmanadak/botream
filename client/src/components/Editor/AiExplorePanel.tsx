import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Input, Progress, Select, Tag } from 'antd';
import { CompassOutlined, ExclamationCircleOutlined, LoadingOutlined, LoginOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import type { ExploreAnswer, ExploreLogEntry, ExploreSessionDto } from '@botream/shared';
import { useAgents } from '@/hooks/useExecutions';
import { t } from '@/i18n';
import { aiService } from '@/services/aiService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { editorActions } from './editorActions';
import { RecordingReview } from './RecordingReview';

interface AiExplorePanelProps {
  prompt: string;
  onPromptChange: (prompt: string) => void;
  onClose: () => void;
  /** Wider modal while results are compared. */
  onWide: (wide: boolean) => void;
}

const LOG_COLORS: Record<ExploreLogEntry['kind'], string> = { thought: palette.textMuted, action: palette.textStrong, problem: palette.danger, info: '#1570ef' };

/**
 * The AI task generator's explore mode: the model works in a browser on the agent like a person,
 * every action is recorded with its real element, and the recording is refined into the task.
 * The person watches, approves clicks that cannot be undone, logs in by hand, and can stop.
 */
export function AiExplorePanel({ prompt, onPromptChange, onClose, onWide }: AiExplorePanelProps) {
  const { message } = App.useApp();
  const { data: agents = [] } = useAgents(true);
  const online = agents.filter((agent) => agent.status === 'Online');
  const [url, setUrl] = useState('https://');
  const [agentId, setAgentId] = useState<number | undefined>();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answerText, setAnswerText] = useState('');
  const logEnd = useRef<HTMLDivElement | null>(null);

  const finished = (session: ExploreSessionDto | undefined) => session !== undefined && session.status !== 'running' && session.status !== 'waiting';
  const { data: session } = useQuery({
    queryKey: ['ai-explore', sessionId],
    queryFn: () => aiService.getExplore(sessionId!),
    enabled: sessionId !== null,
    refetchInterval: (query) => (finished(query.state.data) ? false : 1000),
  });

  // A block body: newer browsers return a promise from scrollIntoView, which React would take for a cleanup.
  useEffect(() => {
    logEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [session?.log.length]);
  // Leaving while it runs stops it (the steps so far are kept on the server for a while).
  useEffect(() => () => void (sessionId && aiService.stopExplore(sessionId).catch(() => undefined)), [sessionId]);

  const recorded = useMemo(() => (session?.result ? editorActions.recordedCommands(session.result.steps) : []), [session?.result]);
  const needsAgentChoice = online.length > 1;

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const started = await aiService.startExplore({ prompt: prompt.trim(), url: url.trim(), ...(agentId !== undefined ? { agentId } : {}) });
      setSessionId(started.id);
    } catch (caught) {
      setError(getErrorMessage(caught, t('The exploration could not start')));
    } finally {
      setStarting(false);
    }
  };

  const answer = async (decision: ExploreAnswer['decision']) => {
    if (!sessionId) return;
    try {
      await aiService.answerExplore(sessionId, { decision, ...(answerText.trim() ? { text: answerText.trim() } : {}) });
      setAnswerText('');
    } catch (caught) {
      message.error(getErrorMessage(caught));
    }
  };

  const stop = async () => {
    if (sessionId) await aiService.stopExplore(sessionId).catch((caught: unknown) => message.error(getErrorMessage(caught)));
  };

  // ── Setup ──
  if (!sessionId) {
    return (
      <div className="flex flex-col gap-3 pt-1">
        <div style={{ color: palette.textMuted }}>
          {t(
            'Describe the task and where it starts. The AI works in a browser on the agent like a person would, and every click and entry is captured with its real element — then the steps are turned into the task. You watch, approve clicks that cannot be undone and log in yourself.',
          )}
        </div>
        <Input.TextArea
          autoFocus
          value={prompt}
          onChange={(event) => onPromptChange(event.target.value)}
          autoSize={{ minRows: 4, maxRows: 10 }}
          maxLength={4000}
          showCount
          placeholder={t('e.g. Search for the customer, open their last order and note the order number and the total')}
        />
        <Input prefix={<span style={{ color: palette.textMuted }}>{t('Start at')}</span>} value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://shop.example.com" />
        {needsAgentChoice && (
          <Select
            placeholder={t('Agent whose browser the AI uses')}
            value={agentId}
            onChange={setAgentId}
            options={online.map((agent) => ({ value: agent.id, label: `${agent.name}${agent.machineName ? ` (${agent.machineName})` : ''}` }))}
          />
        )}
        {error && <Alert type="error" showIcon message={error} />}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>{t('Cancel')}</Button>
          <Button
            type="primary"
            icon={<CompassOutlined />}
            loading={starting}
            disabled={!prompt.trim() || !/^https?:\/\/.+\..+/i.test(url.trim()) || (needsAgentChoice && agentId === undefined)}
            onClick={() => void start()}
          >
            {t('Start exploring')}
          </Button>
        </div>
      </div>
    );
  }

  // ── Done: review the recording ──
  if (session && finished(session) && session.status !== 'failed') {
    return (
      <div className="flex flex-col gap-3 pt-1">
        <Alert type={session.status === 'done' ? 'success' : 'info'} showIcon message={session.result?.summary || (session.status === 'stopped' ? t('Stopped') : t('Done'))} />
        {recorded.length === 0 ? (
          <div className="flex justify-end">
            <Button onClick={onClose}>{t('Close')}</Button>
          </div>
        ) : (
          <RecordingReview
            recorded={recorded}
            description={t('{count} steps recorded', { count: session.result?.steps.length ?? 0 })}
            goal={prompt.trim()}
            refineAtOnce
            onComparing={onWide}
            onInsertRecorded={() => {
              const added = editorActions.insertAfterSelection(recorded);
              message.success(t('Added {count} commands', { count: added }));
              onClose();
            }}
            onInsertRefined={(code) => {
              const added = editorActions.insertRefinedCode(code);
              if (added === null) message.error(t('The refined code is not valid DSL'));
              else {
                message.success(t('Added {count} commands · Ctrl+Z to undo', { count: added }));
                onClose();
              }
            }}
          />
        )}
      </div>
    );
  }

  // ── Running ──
  const question = session?.question;
  return (
    <div className="flex flex-col gap-3 pt-1">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="truncate" style={{ fontWeight: 600, color: palette.textStrong }}>
            {session?.status === 'failed' ? <ExclamationCircleOutlined style={{ color: palette.danger }} /> : <LoadingOutlined />} {session?.title || t('Opening the page…')}
          </div>
          <div className="truncate" style={{ color: palette.textSubtle, fontSize: 12 }}>
            {session?.agentName} · {session?.url ?? url}
          </div>
        </div>
        <Progress type="circle" size={44} percent={session ? Math.round((session.turns / session.maxSteps) * 100) : 0} format={() => `${session?.turns ?? 0}`} />
      </div>

      <div className="overflow-auto rounded-lg px-3 py-2" style={{ maxHeight: 280, background: '#fafafa', border: `1px solid ${palette.border}`, fontSize: 12.5 }}>
        {(session?.log ?? []).map((entry, index) => (
          <div key={index} style={{ color: LOG_COLORS[entry.kind], fontStyle: entry.kind === 'thought' ? 'italic' : undefined, padding: '2px 0' }}>
            {entry.kind === 'action' && <Tag style={{ fontSize: 11, marginInlineEnd: 6 }}>{t('step')}</Tag>}
            {entry.text}
          </div>
        ))}
        <div ref={logEnd} />
      </div>

      {question && (
        <Alert
          type={question.kind === 'approve' ? 'warning' : 'info'}
          showIcon
          icon={question.kind === 'login' ? <LoginOutlined /> : question.kind === 'ask' ? <QuestionCircleOutlined /> : undefined}
          message={question.text}
          description={
            <div className="flex flex-col gap-2 pt-1">
              {question.kind === 'ask' && (
                <Input size="small" placeholder={t('Your answer (optional; or do it in the browser)')} value={answerText} onChange={(event) => setAnswerText(event.target.value)} />
              )}
              <div className="flex gap-2">
                {question.kind === 'approve' ? (
                  <>
                    <Button size="small" danger type="primary" onClick={() => void answer('approve')}>
                      {t('Allow the click')}
                    </Button>
                    <Button size="small" onClick={() => void answer('skip')}>
                      {t('Record it without clicking')}
                    </Button>
                  </>
                ) : (
                  <Button size="small" type="primary" onClick={() => void answer('continue')}>
                    {t('Continue')}
                  </Button>
                )}
                <Button size="small" onClick={() => void answer('stop')}>
                  {t('Stop here')}
                </Button>
              </div>
            </div>
          }
        />
      )}

      {session?.status === 'failed' && <Alert type="error" showIcon message={session.message ?? t('The exploration failed')} />}

      <div className="flex justify-end gap-2">
        {session?.status === 'failed' ? (
          <>
            <Button onClick={onClose}>{t('Close')}</Button>
            <Button onClick={() => setSessionId(null)}>{t('Back')}</Button>
          </>
        ) : (
          <Button danger onClick={() => void stop()}>
            {t('Stop and use the steps so far')}
          </Button>
        )}
      </div>
    </div>
  );
}
