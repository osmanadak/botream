import { useEffect } from 'react';
import { App, Divider, Form, Input, InputNumber, Modal, Select, Switch, TreeSelect } from 'antd';
import { FolderOutlined } from '@ant-design/icons';
import type { FolderDto, HealingPolicy, TaskSummaryDto } from '@task1/shared';
import { useBusinessUnits } from '@/hooks/usePerformance';
import { useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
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
  requirePassingTests: boolean;
}

const HEALING_OPTIONS: { value: HealingPolicy | 'default'; label: string }[] = [
  { value: 'default', label: 'As in the settings' },
  { value: 'auto', label: 'Use the most similar element' },
  { value: 'suggest', label: 'Only suggest it (the step fails)' },
  { value: 'off', label: 'Off' },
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
            requirePassingTests: task.requirePassingTests,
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
            requirePassingTests: values.requirePassingTests,
          },
        });
        message.success('Task updated');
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
      title={task ? 'Task details' : 'New task'}
      okText={task ? 'Save' : 'Create and open'}
      onOk={() => form.submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={submit} requiredMark={false} className="pt-2">
        <Form.Item
          name="name"
          label="Name"
          rules={[
            { required: true, whitespace: true, message: 'Give the task a name' },
            { max: 255 },
            { pattern: /^[^\\/:*?"<>|]+$/, message: 'Cannot contain \\ / : * ? " < > |' },
          ]}
        >
          <Input autoFocus placeholder="e.g. Daily invoice import" />
        </Form.Item>
        <Form.Item name="description" label="Description" rules={[{ max: 1000 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} placeholder="What does this automation do?" />
        </Form.Item>
        {task ? (
          // Editing: the folder can change (moves the task), and the performance figures are set here.
          <>
            <Form.Item name="folderId" label="Folder">
              <TreeSelect allowClear treeDefaultExpandAll placeholder="No folder" treeData={folderOptions(folders, null)} />
            </Form.Item>
            <Divider orientation="left" plain style={{ margin: '8px 0 12px' }}>
              <span style={{ color: palette.textMuted, fontSize: 13 }}>Performance</span>
            </Divider>
            <Form.Item name="businessUnitId" label="Business unit" extra="The department the task works for; its runs and measured loops are reported under it.">
              <Select
                allowClear
                placeholder="None"
                options={businessUnits.map((unit) => ({ value: unit.id, label: unit.name }))}
                notFoundContent="No business units yet (Administration → Performance)"
              />
            </Form.Item>
            <Form.Item name="measurePerformance" label="Measure every run" valuePropName="checked" style={{ marginBottom: 8 }}>
              <Switch />
            </Form.Item>
            {measure && (
              <div className="grid grid-cols-2 gap-3">
                <Form.Item name="unitCount" label="Units per run" rules={[{ required: true, message: 'How many transactions one run handles' }]} extra="Business transactions one run handles">
                  <InputNumber min={1} max={1_000_000} className="w-full" />
                </Form.Item>
                <Form.Item name="humanSeconds" label="Human seconds per unit" extra="How long a person needs for one unit">
                  <InputNumber min={0} className="w-full" placeholder="e.g. 180" />
                </Form.Item>
              </div>
            )}
            <div style={{ color: palette.textSubtle, fontSize: 12 }}>
              Loops inside the task can measure their rounds on their own: <code>loop --measure:true --unitcount --humanseconds</code>.
            </div>
            <Divider orientation="left" plain style={{ margin: '16px 0 12px' }}>
              <span style={{ color: palette.textMuted, fontSize: 13 }}>Self-healing</span>
            </Divider>
            <Form.Item
              name="healingPolicy"
              label="When an element is not found"
              extra="Suggest only suits tasks whose clicks must never go to a wrong element: runs fail as before, and the editor shows the element self-healing would have used. Tasks called through runtask follow their own setting."
            >
              <Select options={HEALING_OPTIONS} />
            </Form.Item>
            <Divider orientation="left" plain style={{ margin: '16px 0 12px' }}>
              <span style={{ color: palette.textMuted, fontSize: 13 }}>Tests</span>
            </Divider>
            <Form.Item
              name="requirePassingTests"
              label="Pushing needs passing tests"
              valuePropName="checked"
              extra="Every active test (editor → Tests) must have passed on the local copy, as it is, before it can be pushed."
            >
              <Switch />
            </Form.Item>
          </>
        ) : (
          // New tasks go into the folder selected in the tree.
          <div className="flex items-center gap-2" style={{ color: palette.textMuted, fontSize: 13 }}>
            <FolderOutlined />
            {folderPath(folders, defaultFolderId) ? (
              <span>
                Created in <strong style={{ color: palette.textStrong }}>{folderPath(folders, defaultFolderId)}</strong>
              </span>
            ) : (
              <span>Created without a folder (select a folder on the left to create it there)</span>
            )}
          </div>
        )}
      </Form>
    </Modal>
  );
}
