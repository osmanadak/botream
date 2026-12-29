import { useEffect, useState } from 'react';
import { Alert, App, Form, Modal, Radio, TreeSelect, Upload, type UploadFile } from 'antd';
import { InboxOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import type { FolderDto, ImportConflictMode, TaskImportResult } from '@botream/shared';
import { t } from '@/i18n';
import { taskService } from '@/services/taskService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { folderOptions } from './folderPath';

interface ImportTasksModalProps {
  open: boolean;
  folders: FolderDto[];
  /** The folder selected in the tree: the default place to import into. */
  defaultFolderId: number | null;
  onClose: () => void;
}

/** One list of the result (imported, renamed, skipped…), shown only when it has entries. */
function ResultList({ title, items, color }: { title: string; items: string[]; color?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3">
      <div style={{ fontWeight: 600, color: color ?? palette.textStrong }}>{title}</div>
      <ul className="m-0 mt-1 max-h-40 overflow-auto pl-5" style={{ color: palette.text, fontSize: 13 }}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Imports a task package (the ZIP of an export) into the local
 * workspace: the tasks are not pushed, so they can be checked first.
 */
export function ImportTasksModal({ open, folders, defaultFolderId, onClose }: ImportTasksModalProps) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [file, setFile] = useState<UploadFile | null>(null);
  const [folderId, setFolderId] = useState<number | null>(defaultFolderId);
  const [conflict, setConflict] = useState<ImportConflictMode>('rename');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TaskImportResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setFolderId(defaultFolderId);
    setConflict('rename');
    setResult(null);
  }, [open, defaultFolderId]);

  const submit = async () => {
    if (!file?.originFileObj) {
      message.warning(t('Choose a ZIP file to import'));
      return;
    }
    setBusy(true);
    try {
      const imported = await taskService.import(file.originFileObj, { ...(folderId ? { folderId } : {}), conflict });
      setResult(imported);
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['tasks'] }), queryClient.invalidateQueries({ queryKey: ['folders'] })]);
    } catch (error) {
      message.error(getErrorMessage(error, t('The package could not be imported')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('Import tasks')}
      okText={result ? t('Close') : t('Import')}
      onOk={result ? onClose : () => void submit()}
      onCancel={onClose}
      cancelButtonProps={{ style: result ? { display: 'none' } : undefined }}
      confirmLoading={busy}
      width={620}
      destroyOnHidden
    >
      {result ? (
        <div className="pt-2">
          <Alert
            type={result.failed.length > 0 ? 'warning' : 'success'}
            showIcon
            message={t('{imported} imported, {skipped} skipped, {failed} not imported', {
              imported: result.imported.length,
              skipped: result.skipped.length,
              failed: result.failed.length,
            })}
            description={t('The tasks are in your local workspace and have not been pushed: check them, then push them.')}
          />
          <ResultList title={t('Imported')} items={result.imported.map((task) => (task.renamedFrom ? t('{path} (renamed from {name})', { path: task.path, name: task.renamedFrom }) : task.path))} />
          <ResultList title={t('Skipped')} items={result.skipped.map((task) => `${task.path}: ${task.reason}`)} />
          <ResultList title={t('Not imported (errors)')} color={palette.danger} items={result.failed.map((task) => `${task.path}: ${task.errors.join('; ')}`)} />
          <ResultList
            title={t('Called tasks that do not exist')}
            color={palette.warning}
            items={result.unresolved.map((item) => t('{path} calls {reference}', { path: item.path, reference: item.reference }))}
          />
        </div>
      ) : (
        <Form layout="vertical" className="pt-2">
          <Form.Item extra={t('A ZIP exported from Botream.')}>
            <Upload.Dragger
              accept=".zip"
              maxCount={1}
              fileList={file ? [file] : []}
              beforeUpload={() => false}
              onChange={({ fileList }) => setFile(fileList.at(-1) ?? null)}
            >
              <p className="ant-upload-drag-icon">
                <InboxOutlined />
              </p>
              <p className="ant-upload-text">{t('Click or drag the ZIP file here')}</p>
            </Upload.Dragger>
          </Form.Item>
          <Form.Item label={t('Import into')} extra={t("The package's folders are created under it.")}>
            <TreeSelect
              allowClear
              treeDefaultExpandAll
              placeholder={t('No folder (top level)')}
              treeData={folderOptions(folders)}
              value={folderId ?? undefined}
              onChange={(value: number | undefined) => setFolderId(value ?? null)}
            />
          </Form.Item>
          <Form.Item label={t('When a task of the same name is already there')}>
            <Radio.Group value={conflict} onChange={(event) => setConflict(event.target.value as ImportConflictMode)}>
              <Radio value="rename">{t('Import it under a new name')}</Radio>
              <Radio value="skip">{t('Skip it')}</Radio>
            </Radio.Group>
          </Form.Item>
        </Form>
      )}
    </Modal>
  );
}
