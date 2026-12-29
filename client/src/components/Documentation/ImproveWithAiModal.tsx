import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Modal, Segmented, Spin } from 'antd';
import { LoadingOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { DocumentationLanguage, DocumentationSource, ImproveDocumentationResponse } from '@botream/shared';
import { getLanguage, t } from '@/i18n';
import { taskDocumentationService } from '@/services/taskDocumentationService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { MarkdownView } from './MarkdownView';

interface ImproveWithAiModalProps {
  open: boolean;
  taskId: number;
  source: DocumentationSource;
  /** The texts as they are in the editors now. */
  technicalDescription: string;
  developerNotes: string;
  onClose: () => void;
  /** Puts the result into the editors (not saved yet). */
  onApply: (result: ImproveDocumentationResponse) => void;
}

function Compare({ title, current, improved }: { title: string; current: string; improved: string }) {
  const box = { border: `1px solid ${palette.border}`, maxHeight: 360, overflow: 'auto' } as const;
  return (
    <div className="mb-4">
      <div style={{ fontWeight: 650, color: palette.textStrong, marginBottom: 6 }}>{title}</div>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-md p-3" style={box}>
          <div style={{ color: palette.textSubtle, fontSize: 12, marginBottom: 6 }}>{t('Now')}</div>
          <MarkdownView text={current} />
        </div>
        <div className="rounded-md p-3" style={{ ...box, borderColor: '#b7d3f7', background: '#f8fbff' }}>
          <div style={{ color: palette.textSubtle, fontSize: 12, marginBottom: 6 }}>{t('Improved by AI')}</div>
          <MarkdownView text={improved} />
        </div>
      </div>
    </div>
  );
}

/**
 * Improve with AI: the server sends the task's generated summary and the written parts to the
 * configured model and gets back a structured technical description and tidied notes. They are
 * shown next to the current texts; Apply puts them into the editors, where the user edits and saves.
 */
export function ImproveWithAiModal({ open, taskId, source, technicalDescription, developerNotes, onClose, onApply }: ImproveWithAiModalProps) {
  const [language, setLanguage] = useState<DocumentationLanguage>(getLanguage());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImproveDocumentationResponse | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const abort = useRef<AbortController | null>(null);

  const run = async (lang: DocumentationLanguage) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const answer = await taskDocumentationService.improve(taskId, { source, language: lang, technicalDescription, developerNotes }, controller.signal);
      if (!controller.signal.aborted) setResult(answer);
    } catch (caught) {
      if (!controller.signal.aborted) setError(getErrorMessage(caught, t('The documentation could not be improved')));
    } finally {
      if (abort.current === controller) setBusy(false);
    }
  };

  // Starts as soon as the window opens.
  useEffect(() => {
    if (!open) return;
    void run(language);
    return () => abort.current?.abort();
    // Only when it opens: a language change asks again through its own button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Seconds since the request, so a slow AI service does not look like a hang.
  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const close = () => {
    abort.current?.abort();
    setBusy(false);
    onClose();
  };

  return (
    <Modal
      open={open}
      onCancel={close}
      width={1100}
      destroyOnHidden
      title={
        <span className="inline-flex items-center gap-2">
          <ThunderboltOutlined /> {t('Improve with AI')}
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2">
            <span style={{ color: palette.textMuted }}>{t('Language')}</span>
            <Segmented<DocumentationLanguage>
              size="small"
              value={language}
              disabled={busy}
              onChange={(value) => {
                setLanguage(value);
                void run(value);
              }}
              options={[
                { value: 'en', label: 'English' },
                { value: 'tr', label: 'Türkçe' },
              ]}
            />
          </span>
          <span className="inline-flex gap-2">
            <Button onClick={close}>{t('Cancel')}</Button>
            <Button disabled={busy} onClick={() => void run(language)}>
              {t('Try again')}
            </Button>
            <Button type="primary" disabled={!result || busy} onClick={() => result && onApply(result)}>
              {t('Apply to the editors')}
            </Button>
          </span>
        </div>
      }
    >
      <p style={{ color: palette.textMuted, marginTop: 0 }}>
        {t('The AI rewrites the technical description (purpose, inputs, process steps, outputs, error handling, dependencies) and tidies the developer notes from the task as it is now. Nothing is saved until you apply, check and save.')}
      </p>
      {busy && (
        <div className="flex flex-col items-center gap-3 py-10">
          <Spin indicator={<LoadingOutlined spin style={{ fontSize: 28 }} />} />
          <span style={{ color: palette.textMuted }}>{t('The AI model is writing… {seconds} s', { seconds: elapsed })}</span>
        </div>
      )}
      {error && <Alert type="error" showIcon message={error} className="mb-3" />}
      {result && (
        <>
          <Compare title={t('Technical description')} current={technicalDescription} improved={result.technicalDescription} />
          <Compare title={t('Developer notes')} current={developerNotes} improved={result.developerNotes} />
          <div style={{ color: palette.textSubtle, fontSize: 12 }}>{t('Written by {model}. Check the text before you save it.', { model: result.model })}</div>
        </>
      )}
    </Modal>
  );
}
