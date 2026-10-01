import { useEffect } from 'react';
import { App, Form, Input, Modal, TreeSelect } from 'antd';
import { FolderOutlined } from '@ant-design/icons';
import type { FolderDto, TaskSummaryDto } from '@task1/shared';
import { useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { folderPath } from './folderPath';

interface TaskFormValues {
  name: string;
  description?: string;
  folderId?: number;
}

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

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(
      task
        ? { name: task.name, description: task.description ?? undefined, folderId: task.folderId ?? undefined }
        : { folderId: defaultFolderId ?? undefined },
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
        await update.mutateAsync({ id: task.id, request });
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
          // Editing: the folder can change (moves the task).
          <Form.Item name="folderId" label="Folder">
            <TreeSelect allowClear treeDefaultExpandAll placeholder="No folder" treeData={folderOptions(folders, null)} />
          </Form.Item>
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
