import { useEffect } from 'react';
import { App, Divider, Form, Input, InputNumber, Modal, Select, Switch, TreeSelect } from 'antd';
import { FolderOutlined } from '@ant-design/icons';
import type { FolderDto, HealingPolicy, TaskSummaryDto } from '@task1/shared';
import { useBusinessUnits } from '@/hooks/usePerformance';
import { useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';
import { folderPath } from './folderPath';

interface TaskFormValues {
  name: string;
  description?: string;
  folderId?: number;
  measurePerformance: boolean;
  businessUnitId?: number | null;
  unitCount: number;
  humanSeconds?: number | null;
  healingPolicy: HealingPolicy | 'default';
}

const HEALING_OPTIONS: { value: HealingPolicy | 'default'; label: string }[] = [
  { value: 'default', label: t('As in the settings') },
  { value: 'auto', label: t('Use the most similar element') },
  { value: 'suggest', label: t('Only suggest it (the step fails)') },
  { value: 'off', label: t('Off') },
];

interface TaskFormModalProps {
  open: boolean;
  /** Edit this task's details; create a new task when null. */
  task: TaskSummaryDto | null;
  folders: FolderDto[];
  defaultFolderId: number | null;
  onClose: () => void;
  onCreated: (taskId: number) => void;
}

interface FolderOption {
  value: number;
  title: string;
  children: FolderOption[];
}

function folderOptions(folders: FolderDto[], parentId: number | null): FolderOption[] {
  return folders
    .filter((folder) => folder.parentFolderId === parentId)
    .map((folder) => ({ value: folder.id, title: folder.name, children: folderOptions(folders, folder.id) }));
}

export function TaskFormModal({ open, task, folders, defaultFolderId, onClose, onCreated }: TaskFormModalProps) {
  const [form] = Form.useForm<TaskFormValues>();
  const { message } = App.useApp();
  const { create, update } = useTaskMutations();
  const { data: businessUnits = [] } = useBusinessUnits(open && task !== null);
  const measure = Form.useWatch('measurePerformance', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      task
        ? {
            name: task.name,
            description: task.description ?? undefined,
            folderId: task.folderId ?? undefined,
            measurePerformance: task.performance.measurePerformance,
            businessUnitId: task.performance.businessUnitId,
            unitCount: task.performance.unitCount,
            humanSeconds: task.performance.humanSeconds,
            healingPolicy: task.healingPolicy ?? 'default',
          }
        : { folderId: defaultFolderId ?? undefined, measurePerformance: false, unitCount: 1 },
    );
  }, [open, task, defaultFolderId, form]);

  const submit = async (values: TaskFormValues) => {
    const request = {
      name: values.name.trim(),
      description: values.description?.trim() || null,
      // A new task goes into the folder selected in the tree.
      folderId: task ? (values.folderId ?? null) : defaultFolderId,
    };
    try {
      if (task) {
        await update.mutateAsync({
          id: task.id,
          request: {
            ...request,
            performance: {
              measurePerformance: values.measurePerformance,
              businessUnitId: values.businessUnitId ?? null,
              unitCount: values.unitCount || 1,
              humanSeconds: values.humanSeconds ?? null,
            },
            healingPolicy: values.healingPolicy === 'default' ? null : values.healingPolicy,
          },
        });
        message.success(t('Task updated'));
        onClose();
      } else {
        const created = await create.mutateAsync(request);
        onCreated(created.id);
      }
    } catch (error) {
      form.setFields([{ name: 'name', errors: [getErrorMessage(error)] }]);
    }
  };

  return (
    <Modal
      open={open}
      title={task ? t('Task details') : t('New task')}
      okText={task ? t('Save') : t('Create and open')}
      onOk={() => form.submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={submit} requiredMark={false} className="pt-2">
        <Form.Item
          name="name"
          label={t('Name')}
          rules={[
            { required: true, whitespace: true, message: t('Give the task a name') },
            { max: 255 },
            { pattern: /^[^\\/:*?"<>|]+$/, message: t('Cannot contain {characters}', { characters: '\\ / : * ? " < > |' }) },
          ]}
        >
          <Input autoFocus placeholder={t('e.g. Daily invoice import')} />
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 1000 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder={t('What does this automation do?')} />
        </Form.Item>
        {task ? (
          // Editing: the folder can change (moves the task), and the performance figures are set here.
          <>
            <Form.Item name="folderId" label={t('Folder')}>
              <TreeSelect allowClear treeDefaultExpandAll placeholder={t('No folder')} treeData={folderOptions(folders, null)} />
            </Form.Item>
            <Divider orientation="left" plain style={{ margin: '8px 0 12px' }}>
              <span style={{ color: palette.textMuted, fontSize: 13 }}>{t('Performance')}</span>
            </Divider>
            <Form.Item name="businessUnitId" label={t('Business unit')} extra={t('The department the task works for; its runs and measured loops are reported under it.')}>
              <Select
                allowClear
                placeholder={t('None')}
                options={businessUnits.map((unit) => ({ value: unit.id, label: unit.name }))}
                notFoundContent={t('No business units yet (Administration → Performance)')}
              />
            </Form.Item>
            <Form.Item name="measurePerformance" label={t('Measure every run')} valuePropName="checked" style={{ marginBottom: 8 }}>
              <Switch />
            </Form.Item>
            {measure && (
              <div className="grid grid-cols-2 gap-3">
                <Form.Item name="unitCount" label={t('Units per run')} rules={[{ required: true, message: t('How many transactions one run handles') }]} extra={t('Business transactions one run handles')}>
                  <InputNumber min={1} max={1_000_000} className="w-full" />
                </Form.Item>
                <Form.Item name="humanSeconds" label={t('Human seconds per unit')} extra={t('How long a person needs for one unit')}>
                  <InputNumber min={0} className="w-full" placeholder={t('e.g. {example}', { example: 180 })} />
                </Form.Item>
              </div>
            )}
            <div style={{ color: palette.textSubtle, fontSize: 12 }}>
              {t('Loops inside the task can measure their rounds on their own:')} <code>loop --measure:true --unitcount --humanseconds</code>.
            </div>
            <Divider orientation="left" plain style={{ margin: '16px 0 12px' }}>
              <span style={{ color: palette.textMuted, fontSize: 13 }}>{t('Self-healing')}</span>
            </Divider>
            <Form.Item
              name="healingPolicy"
              label={t('When an element is not found')}
              extra={t('Suggest only suits tasks whose clicks must never go to a wrong element: runs fail as before, and the editor shows the element self-healing would have used. Tasks called through runtask follow their own setting.')}
            >
              <Select options={HEALING_OPTIONS} />
            </Form.Item>
          </>
        ) : (
          // New tasks go into the folder selected in the tree.
          <div className="flex items-center gap-2" style={{ color: palette.textMuted, fontSize: 13 }}>
            <FolderOutlined />
            {folderPath(folders, defaultFolderId) ? (
              <span>
                {t('Created in')} <strong style={{ color: palette.textStrong }}>{folderPath(folders, defaultFolderId)}</strong>
              </span>
            ) : (
              <span>{t('Created without a folder (select a folder on the left to create it there)')}</span>
            )}
          </div>
        )}
      </Form>
    </Modal>
  );
}
