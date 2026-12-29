import { useEffect, useState } from 'react';
import { Alert, App, Button, Card, Drawer, Dropdown, Result, Segmented, Skeleton, Space, Tag, Tooltip } from 'antd';
import { DownOutlined, EditOutlined, FilePdfOutlined, FileTextOutlined, FolderOutlined, SaveOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { DocumentationLanguage, DocumentationSource, TaskDocumentationDto } from '@botream/shared';
import { useSaveTaskDocumentation, useTaskDocumentation } from '@/hooks/useTaskDocumentation';
import { getLanguage, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage, toApiError } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';
import { GeneratedSections } from './GeneratedSections';
import { ImproveWithAiModal } from './ImproveWithAiModal';
import { MarkdownEditor, MarkdownView } from './MarkdownView';
import { useDocumentationPdf } from './useDocumentationPdf';

interface TaskDocumentationDrawerProps {
  /** The task to document; null while closed. */
  taskId: number | null;
  open: boolean;
  /** Where to generate from at first: the published version or the user's local copy. */
  initialSource: DocumentationSource;
  onClose: () => void;
  /** The editor has changes that are not saved to the local copy (they are not in the summary yet). */
  editorDirty?: boolean;
}

const PDF_LANGUAGES: { key: DocumentationLanguage; label: string }[] = [
  { key: 'en', label: 'English' },
  { key: 'tr', label: 'Türkçe' },
];

function generatedLine(doc: TaskDocumentationDto): string {
  const date = formatDateTime(doc.generatedAt);
  if (doc.source === 'local') {
    return doc.versionNumber === null
      ? t('Generated from your local copy (never published) on {date}', { date })
      : t('Generated from your local copy (based on version {version}) on {date}', { version: doc.versionNumber, date });
  }
  return t('Generated from version {version} on {date}', { version: doc.versionNumber ?? '?', date });
}

/**
 * A task's documentation: the technical description and developer notes people write (Markdown,
 * edited with a preview), and the technical summary generated from the task as it is now, so the
 * document follows every change. Improve with AI rewrites the written parts; Download PDF makes
 * the report for the next developer or a manager.
 */
export function TaskDocumentationDrawer({ taskId, open, initialSource, onClose, editorDirty = false }: TaskDocumentationDrawerProps) {
  const { message, modal } = App.useApp();
  const [source, setSource] = useState<DocumentationSource>(initialSource);
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [improveOpen, setImproveOpen] = useState(false);
  const { data: doc, isPending, isError, error } = useTaskDocumentation(taskId, source, open);
  const save = useSaveTaskDocumentation(taskId);
  const pdf = useDocumentationPdf();

  // Each opening starts from the requested source, out of edit mode.
  useEffect(() => {
    if (!open) return;
    setSource(initialSource);
    setEditing(false);
  }, [open, initialSource, taskId]);

  const dirty = editing && doc !== undefined && (description !== doc.technicalDescription || notes !== doc.developerNotes);

  const startEditing = (next?: { technicalDescription: string; developerNotes: string }) => {
    if (!doc) return;
    setDescription(next?.technicalDescription ?? (editing ? description : doc.technicalDescription));
    setNotes(next?.developerNotes ?? (editing ? notes : doc.developerNotes));
    setEditing(true);
  };

  const confirmDiscard = (then: () => void) => {
    if (!dirty) return then();
    modal.confirm({
      title: t('Discard your changes to the documentation?'),
      content: t('What you wrote since the last save will be lost.'),
      okText: t('Discard'),
      okButtonProps: { danger: true },
      onOk: then,
    });
  };

  const close = () =>
    confirmDiscard(() => {
      setEditing(false);
      onClose();
    });

  const saveTexts = async () => {
    try {
      await save.mutateAsync({ technicalDescription: description, developerNotes: notes });
      setEditing(false);
      message.success(t('Documentation saved'));
    } catch (caught) {
      message.error(getErrorMessage(caught, t('The documentation could not be saved')));
    }
  };

  const stale =
    doc && doc.documentationVersion !== null && doc.currentVersionNumber !== null && doc.currentVersionNumber > doc.documentationVersion
      ? t('The task changed since this description was written (version {from} → {to}).', { from: doc.documentationVersion, to: doc.currentVersionNumber })
      : null;

  const uiLanguage = getLanguage();
  const download = (language: DocumentationLanguage) => {
    if (taskId !== null) void pdf.download(taskId, source, language);
  };

  const aiHint = !doc?.aiAvailable ? t('An administrator sets up the AI model under Administration → Settings → AI') : undefined;

  const body = () => {
    if (isPending) return <Skeleton active paragraph={{ rows: 10 }} />;
    if (isError || !doc) {
      return <Result status={toApiError(error)?.statusCode === 404 ? '404' : 'error'} title={t('The documentation could not be loaded')} subTitle={getErrorMessage(error)} />;
    }
    return (
      <>
        <div className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span style={{ fontSize: 18, fontWeight: 650, color: palette.textStrong }}>{doc.name}</span>
            {doc.versionNumber !== null && <Tag bordered={false}>v{doc.versionNumber}</Tag>}
            {doc.source === 'local' && (
              <Tag bordered={false} color="blue">
                {t('Local copy')}
              </Tag>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3" style={{ color: palette.textMuted, fontSize: 13 }}>
            {doc.folderPath && (
              <span className="inline-flex items-center gap-1">
                <FolderOutlined /> {doc.folderPath}
              </span>
            )}
            <span>{generatedLine(doc)}</span>
          </div>
          {doc.description && <div className="mt-2">{doc.description}</div>}
          {doc.hasLocalCopy && doc.currentVersionNumber !== null && (
            <Segmented<DocumentationSource>
              className="mt-3"
              value={source}
              onChange={(value) => confirmDiscard(() => {
                setEditing(false);
                setSource(value);
              })}
              options={[
                { value: 'published', label: t('Published version') },
                { value: 'local', label: t('My local copy') },
              ]}
            />
          )}
        </div>

        {doc.source === 'local' && editorDirty && <Alert className="mb-3" type="info" showIcon message={t('Unsaved changes in the editor are not included: save them to see them here.')} />}
        {doc.source === 'local' && doc.localModified && <Alert className="mb-3" type="info" showIcon message={t('Your local copy has changes that are not published yet.')} />}
        {stale && <Alert className="mb-3" type="warning" showIcon message={stale} description={t('Check the written parts against the task, then save them again.')} />}

        <Card
          size="small"
          className="mb-4"
          title={t('Written documentation')}
          extra={
            doc.canEdit && (
              <Space size={8}>
                <Tooltip title={aiHint ?? t('Rewrite the written parts into a clean, well-structured document')}>
                  <Button icon={<ThunderboltOutlined />} disabled={!doc.aiAvailable} onClick={() => setImproveOpen(true)}>
                    {t('Improve with AI')}
                  </Button>
                </Tooltip>
                {editing ? (
                  <>
                    <Button onClick={() => confirmDiscard(() => setEditing(false))}>{t('Cancel')}</Button>
                    <Button type="primary" icon={<SaveOutlined />} loading={save.isPending} disabled={!dirty} onClick={() => void saveTexts()}>
                      {t('Save')}
                    </Button>
                  </>
                ) : (
                  <Button icon={<EditOutlined />} onClick={() => startEditing()}>
                    {t('Edit')}
                  </Button>
                )}
              </Space>
            )
          }
        >
          <div className="mb-2" style={{ fontWeight: 650, color: palette.textStrong }}>
            {t('Technical description')}
          </div>
          {editing ? (
            <MarkdownEditor
              label={t('Technical description')}
              value={description}
              onChange={setDescription}
              placeholder={t('What the task is for, what it needs, what it does step by step, what it produces. Markdown: # heading, - list, **bold**, `code`.')}
            />
          ) : (
            <MarkdownView text={doc.technicalDescription} />
          )}
          <div className="mb-2 mt-5" style={{ fontWeight: 650, color: palette.textStrong }}>
            {t('Developer notes')}
          </div>
          {editing ? (
            <MarkdownEditor
              label={t('Developer notes')}
              value={notes}
              onChange={setNotes}
              placeholder={t('Things the next developer should know: fragile screens, test data, known issues, to-dos.')}
            />
          ) : (
            <MarkdownView text={doc.developerNotes} />
          )}
          {doc.documentationUpdatedAt && doc.documentationUpdatedBy && (
            <div className="mt-4" style={{ color: palette.textSubtle, fontSize: 12 }}>
              {doc.documentationVersion === null
                ? t('Last saved by {user} on {date}', { user: doc.documentationUpdatedBy, date: formatDateTime(doc.documentationUpdatedAt) })
                : t('Last saved by {user} on {date}, for version {version}', {
                    user: doc.documentationUpdatedBy,
                    date: formatDateTime(doc.documentationUpdatedAt),
                    version: doc.documentationVersion,
                  })}
            </div>
          )}
        </Card>

        <div className="mb-2 flex items-center gap-2" style={{ fontWeight: 650, color: palette.textStrong }}>
          {t('Technical summary')}
          <span style={{ color: palette.textSubtle, fontWeight: 400, fontSize: 12 }}>{t('Generated from the task: it follows every change')}</span>
        </div>
        <GeneratedSections doc={doc} />

        {taskId !== null && (
          <ImproveWithAiModal
            open={improveOpen}
            taskId={taskId}
            source={source}
            technicalDescription={editing ? description : doc.technicalDescription}
            developerNotes={editing ? notes : doc.developerNotes}
            onClose={() => setImproveOpen(false)}
            onApply={(result) => {
              setImproveOpen(false);
              startEditing(result);
              message.info(t('The AI text is in the editors: check it, change what you like and save.'));
            }}
          />
        )}
      </>
    );
  };

  return (
    <Drawer
      open={open}
      onClose={close}
      width={1000}
      destroyOnHidden
      title={
        <span className="inline-flex items-center gap-2">
          <FileTextOutlined /> {t('Documentation')}
        </span>
      }
      extra={
        <Dropdown.Button
          icon={<DownOutlined />}
          loading={pdf.busy}
          disabled={!doc}
          onClick={() => download(uiLanguage)}
          menu={{ items: PDF_LANGUAGES.map((item) => ({ key: item.key, label: item.label })), onClick: ({ key }) => download(key as DocumentationLanguage) }}
        >
          <FilePdfOutlined /> {t('Download PDF')}
        </Dropdown.Button>
      }
    >
      {body()}
    </Drawer>
  );
}
