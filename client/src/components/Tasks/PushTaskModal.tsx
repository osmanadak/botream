import { useEffect } from 'react';
import { App, Checkbox, Form, Input, Modal } from 'antd';
import type { TaskDetailDto, TaskSummaryDto } from '@botream/shared';
import { useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { t } from '@/i18n';
import { getErrorMessage } from '@/utils/apiError';

interface PushTaskModalProps {
  /** The pulled task to push; null closes the dialog. */
  task: Pick<TaskSummaryDto, 'id' | 'name' | 'versionNumber'> | null;
  onClose: () => void;
  onPushed?: (task: TaskDetailDto) => void;
}

interface PushForm {
  notes: string;
  keepPulled: boolean;
}

/** Publishes the user's pulled copy as the next public version. */
export function PushTaskModal({ task, onClose, onPushed }: PushTaskModalProps) {
  const { message } = App.useApp();
  const { push } = useTaskMutations();
  const [form] = Form.useForm<PushForm>();

  useEffect(() => {
    if (task) form.setFieldsValue({ notes: '', keepPulled: false });
  }, [task, form]);

  const submit = async ({ notes, keepPulled }: PushForm) => {
    if (!task) return;
    try {
      const pushed = await push.mutateAsync({ id: task.id, request: { notes: notes.trim() || null, keepPulled } });
      message.success(t("Pushed '{name}' as version {version}", { name: task.name, version: pushed.versionNumber }));
      onClose();
      onPushed?.(pushed);
    } catch (error) {
      message.error(getErrorMessage(error, t('Push failed')));
    }
  };

  const next = (task?.versionNumber ?? 0) + 1;
  return (
    <Modal
      open={task !== null}
      title={t('Push “{name}”', { name: task?.name ?? '' })}
      okText={t('Push as version {version}', { version: next })}
      onOk={() => form.submit()}
      confirmLoading={push.isPending}
      onCancel={onClose}
      destroyOnHidden
    >
      <p style={{ color: palette.textMuted, marginTop: 0 }}>
        {t('Your local copy becomes the public version that schedules and runs use.')}{' '}
        {task?.versionNumber ? t('The public version is now {version}.', { version: task.versionNumber }) : t('This is the first push: the task becomes public.')}
      </p>
      <Form<PushForm> form={form} layout="vertical" onFinish={(values) => void submit(values)} initialValues={{ notes: '', keepPulled: false }}>
        <Form.Item name="notes" label={t('What changed?')}>
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} maxLength={1000} placeholder={t('Version note (optional)')} autoFocus />
        </Form.Item>
        <Form.Item name="keepPulled" valuePropName="checked" style={{ marginBottom: 0 }}>
          <Checkbox>{t('Keep it pulled to continue working on it (others cannot pull it meanwhile)')}</Checkbox>
        </Form.Item>
      </Form>
    </Modal>
  );
}
