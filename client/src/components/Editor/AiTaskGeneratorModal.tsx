import { useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Input, Modal, Radio, Segmented, Spin } from 'antd';
import { LoadingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { serializeDsl, type GenerateTaskResponse } from '@botream/shared';
import { t } from '@/i18n';
import { aiService } from '@/services/aiService';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { AiExplorePanel } from './AiExplorePanel';
import { editorActions } from './editorActions';

type Mode = 'append' | 'replace';

interface AiTaskGeneratorModalProps {
  open: boolean;
  onClose: () => void;
}

const EXAMPLE = t(
  'e.g. Open https://shop.example.com, search for the customer given as input, read the first 5 order numbers into a list and write them to C:\\Reports\\orders.txt',
);

/**
 * AI Task Generator: the user describes the task, the server asks the configured model for DSL,
 * and the result is appended to or replaces the task (one undo step). Invalid code is shown with
 * its problems so the user can still take it into the code editor.
 */
export function AiTaskGeneratorModal({ open, onClose }: AiTaskGeneratorModalProps) {
  const { message } = App.useApp();
  const commandCount = useEditorStore((state) => state.commands.length);
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<Mode>('append');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<GenerateTaskResponse | null>(null);
  const [elapsed, setElapsed] = useState(0);
  /** write: the model writes DSL; explore: it works in a browser and the steps are recorded. */
  const [kind, setKind] = useState<'write' | 'explore'>('write');
  const [wide, setWide] = useState(false);
  const abort = useRef<AbortController | null>(null);

  // Seconds since Generate, so a slow AI service does not look like a hang.
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setDraft(null);
    setWide(false);
    if (useEditorStore.getState().commands.length === 0) setMode('replace');
  }, [open]);

  const close = () => {
    abort.current?.abort();
    setBusy(false);
    onClose();
  };

  const apply = (code: string) => {
    const added = editorActions.insertGeneratedCode(code, mode);
    if (added === null) return false;
    message.success(
      mode === 'replace'
        ? added === 1
          ? t('Task replaced with 1 command · Ctrl+Z to undo')
          : t('Task replaced with {count} commands · Ctrl+Z to undo', { count: added })
        : added === 1
          ? t('Added 1 command · Ctrl+Z to undo')
          : t('Added {count} commands · Ctrl+Z to undo', { count: added }),
    );
    setPrompt('');
    close();
    return true;
  };

  /** Invalid code goes into the code tab as text, where the problems are marked. */
  const applyAsText = (code: string) => {
    const store = useEditorStore.getState();
    const current = serializeDsl(store.commands);
    store.setMode('code');
    store.setCode(mode === 'replace' || !current.trim() ? code : `${current}\n${code}`);
    message.info(t('Inserted into the code tab: fix the marked lines'));
    setPrompt('');
    close();
  };

  const generate = async () => {
    const text = prompt.trim();
    if (!text) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    setDraft(null);
    try {
      const currentCode = mode === 'append' ? serializeDsl(useEditorStore.getState().commands) : '';
      const result = await aiService.generateTask({ prompt: text, currentCode, mode }, controller.signal);
      if (controller.signal.aborted) return;
      if (result.problems.length > 0 || !apply(result.code)) setDraft(result);
    } catch (caught) {
      if (!controller.signal.aborted) setError(getErrorMessage(caught, t('The task could not be generated')));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={close}
      width={wide ? 1100 : 680}
      destroyOnHidden
      title={
        <span className="flex items-center gap-2">
          <ThunderboltOutlined style={{ color: palette.primary }} /> {t('AI Task Generator')}
        </span>
      }
      footer={
        kind === 'explore' ? null : draft ? (
          <>
            <Button onClick={() => setDraft(null)}>{t('Back')}</Button>
            <Button type="primary" onClick={() => applyAsText(draft.code)}>
              {t('Insert into code anyway')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={close}>{t('Cancel')}</Button>
            <Button type="primary" icon={<ThunderboltOutlined />} loading={busy} disabled={!prompt.trim()} onClick={() => void generate()}>
              {t('Generate')}
            </Button>
          </>
        )
      }
    >
      <Segmented<'write' | 'explore'>
        className="mb-3"
        value={kind}
        onChange={setKind}
        disabled={busy}
        options={[
          { value: 'write', label: t('Write the task') },
          { value: 'explore', label: t('Explore in a browser (captures the elements)') },
        ]}
      />
      {kind === 'explore' ? (
        <AiExplorePanel prompt={prompt} onPromptChange={setPrompt} onClose={close} onWide={setWide} />
      ) : draft ? (
        <div className="flex flex-col gap-3 pt-1">
          <Alert
            type="warning"
            showIcon
            message={t('The generated code still has problems')}
            description={
              <ul className="m-0 pl-4">
                {draft.problems.slice(0, 8).map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            }
          />
          <pre
            className="m-0 max-h-80 overflow-auto rounded-lg p-3"
            style={{ background: '#f8f9fb', border: `1px solid ${palette.border}`, fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 }}
          >
            {draft.code}
          </pre>
        </div>
      ) : (
        <div className="flex flex-col gap-3 pt-1">
          <div style={{ color: palette.textMuted }}>
            {t('Describe what the task should do. The AI writes the commands; you can review and edit them afterwards.')}
          </div>
          <Input.TextArea
            autoFocus
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void generate();
            }}
            autoSize={{ minRows: 5, maxRows: 12 }}
            maxLength={4000}
            showCount
            placeholder={EXAMPLE}
            disabled={busy}
          />
          <Radio.Group value={mode} onChange={(event) => setMode(event.target.value as Mode)} disabled={busy}>
            <Radio value="append">{t('Append to the task')}</Radio>
            <Radio value="replace">{t('Replace the task')}</Radio>
          </Radio.Group>
          {mode === 'replace' && commandCount > 0 && (
            <div style={{ color: palette.warning, fontSize: 13 }}>
              {commandCount === 1
                ? t('The current command is replaced (Ctrl+Z brings it back).')
                : t('The current {count} commands are replaced (Ctrl+Z brings them back).', { count: commandCount })}
            </div>
          )}
          {busy && (
            <div className="flex items-center gap-2" style={{ color: palette.textMuted }}>
              <Spin indicator={<LoadingOutlined spin />} size="small" />
              <span>
                {t('Generating…')} {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}
                {elapsed >= 30 && ` · ${t('the AI service may be busy; Cancel stops waiting')}`}
              </span>
            </div>
          )}
          {error && <Alert type="error" showIcon message={error} />}
        </div>
      )}
    </Modal>
  );
}
