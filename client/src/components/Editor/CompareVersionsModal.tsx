import { useEffect, useState } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Empty, Modal, Select, Spin } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { useTaskVersions } from '@/hooks/useTasks';
import { t } from '@/i18n';
import { taskService } from '@/services/taskService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { DSL_LANGUAGE_ID, DSL_THEME, setupMonaco } from './monaco/setupMonaco';

setupMonaco();

/** A side of the comparison: a public version, or what is in the editor now. */
export type CompareSide = number | 'editor';

interface CompareVersionsModalProps {
  taskId: number;
  open: boolean;
  onClose: () => void;
  /** The editor's text, offered as a side (e.g. the local copy against the version it was pulled from). */
  editor?: { label: string; text: string };
  /** Sides to start with; by default the editor against its base version, else the last two versions. */
  initial?: { left?: CompareSide; right?: CompareSide };
}

function useSideText(taskId: number, side: CompareSide | undefined, editorText: string | undefined) {
  const version = useQuery({
    queryKey: ['tasks', 'version', taskId, side],
    queryFn: () => taskService.getVersion(taskId, side as number),
    enabled: typeof side === 'number',
    staleTime: Infinity,
  });
  if (side === 'editor') return { text: editorText ?? '', loading: false, error: null };
  if (side === undefined) return { text: '', loading: false, error: null };
  return { text: version.data?.dslText ?? '', loading: version.isPending, error: version.error };
}

/** Side-by-side differences between two versions of a task, or a version and the editor. */
export function CompareVersionsModal({ taskId, open, onClose, editor, initial }: CompareVersionsModalProps) {
  const { data: versions = [], isPending } = useTaskVersions(taskId, open);
  const [left, setLeft] = useState<CompareSide | undefined>();
  const [right, setRight] = useState<CompareSide | undefined>();

  // Choose the sides each time the dialog opens.
  useEffect(() => {
    if (!open || isPending) return;
    const latest = versions[0]?.versionNumber;
    const previous = versions[1]?.versionNumber;
    setRight(initial?.right ?? (editor ? 'editor' : latest));
    setLeft(initial?.left ?? (editor ? latest : previous));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [open, isPending]);

  const leftText = useSideText(taskId, left, editor?.text);
  const rightText = useSideText(taskId, right, editor?.text);

  const options = [
    ...(editor ? [{ value: 'editor' as CompareSide, label: editor.label }] : []),
    ...versions.map((version) => ({
      value: version.versionNumber as CompareSide,
      label: `${t('Version {version}', { version: version.versionNumber })} · ${version.createdBy}${version.notes ? ` · ${version.notes}` : ''}`,
    })),
  ];
  const same = left !== undefined && left === right;
  const identical = !same && !leftText.loading && !rightText.loading && leftText.text === rightText.text && left !== undefined && right !== undefined;
  const error = leftText.error ?? rightText.error;

  return (
    <Modal open={open} onCancel={onClose} footer={null} title={t('Compare versions')} width="min(1400px, 94vw)" destroyOnHidden>
      <div className="mb-3 flex items-center gap-3">
        <Select<CompareSide> className="min-w-0 flex-1" value={left} onChange={setLeft} options={options} placeholder={t('Older')} loading={isPending} />
        <button
          type="button"
          aria-label={t('Swap sides')}
          title={t('Swap sides')}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent hover:bg-gray-100"
          onClick={() => {
            setLeft(right);
            setRight(left);
          }}
        >
          <SwapOutlined style={{ color: palette.textMuted }} />
        </button>
        <Select<CompareSide> className="min-w-0 flex-1" value={right} onChange={setRight} options={options} placeholder={t('Newer')} loading={isPending} />
      </div>
      {error ? <Alert type="error" showIcon message={getErrorMessage(error)} className="mb-3" /> : null}
      {identical && <Alert type="success" showIcon message={t('No differences')} className="mb-3" />}
      {!isPending && options.length < 2 ? (
        <Empty description={t('There is nothing to compare yet: the task has fewer than two versions')} />
      ) : (
        <div style={{ height: '68vh', border: `1px solid ${palette.border}`, borderRadius: 8, overflow: 'hidden' }}>
          {leftText.loading || rightText.loading ? (
            <div className="flex h-full items-center justify-center">
              <Spin />
            </div>
          ) : (
            <DiffEditor
              language={DSL_LANGUAGE_ID}
              theme={DSL_THEME}
              original={leftText.text}
              modified={rightText.text}
              options={{
                readOnly: true,
                originalEditable: false,
                renderSideBySide: true,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                fontFamily: "'Cascadia Code', 'JetBrains Mono', Consolas, monospace",
                fontSize: 13,
                lineHeight: 22,
                automaticLayout: true,
                wordWrap: 'on',
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
