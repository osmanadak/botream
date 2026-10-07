import { useEffect } from 'react';
import { Alert, App, Button, Checkbox, Form, Input, Modal } from 'antd';
import { CaretRightOutlined } from '@ant-design/icons';
import type { TaskDetailDto, TaskSummaryDto } from '@task1/shared';
import { isTestRunning, useTaskTestMutations, useTaskTests } from '@/hooks/useTaskTests';
import { useTaskMutations } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

interface PushTaskModalProps {
  /** The pulled task to push; null closes the dialog. */
  task: (Pick<TaskSummaryDto, 'id' | 'name' | 'versionNumber'> & { requirePassingTests?: boolean }) | null;
  onClose: () => void;
  onPushed?: (task: TaskDetailDto) => void;
}

interface PushForm {
  notes: string;
  keepPulled: boolean;
}

/** Publishes the user's pulled copy as the next public version, with the state of its tests. */
export function PushTaskModal({ task, onClose, onPushed }: PushTaskModalProps) {
  const { message } = App.useApp();
  const { push } = useTaskMutations();
  const [form] = Form.useForm<PushForm>();
  const { data: tests = [] } = useTaskTests(task?.id ?? null, 'local', task !== null);
  const { run } = useTaskTestMutations(task?.id ?? null, 'local');
  const active = tests.filter((test) => test.isActive);
  const running = active.some(isTestRunning);
  const passed = active.filter((test) => test.lastRun?.status === 'Passed' && test.lastRun.current).length;
  const blocked = Boolean(task?.requirePassingTests) && active.length > 0 && passed < active.length;

  useEffect(() => {
    if (task) form.setFieldsValue({ notes: '', keepPulled: false });
  }, [task, form]);

  const submit = async ({ notes, keepPulled }: PushForm) => {
    if (!task) return;
    try {
      const pushed = await push.mutateAsync({ id: task.id, request: { notes: notes.trim() || null, keepPulled } });
      message.success(`Pushed '${task.name}' as version ${pushed.versionNumber}`);
      onClose();
      onPushed?.(pushed);
    } catch (error) {
      message.error(getErrorMessage(error, 'Push failed'));
    }
  };

  const runTests = async () => {
    try {
      await run.mutateAsync({});
    } catch (error) {
      message.error(getErrorMessage(error, 'The tests could not start'));
    }
  };

  const next = (task?.versionNumber ?? 0) + 1;
  return (
    <Modal
      open={task !== null}
      title={`Push “${task?.name ?? ''}”`}
      okText={`Push as version ${next}`}
      onOk={() => form.submit()}
      okButtonProps={{ disabled: blocked || running }}
      confirmLoading={push.isPending}
      onCancel={onClose}
      destroyOnHidden
    >
      <p style={{ color: palette.textMuted, marginTop: 0 }}>
        Your local copy becomes the public version that schedules and runs use. {task?.versionNumber ? `The public version is now ${task.versionNumber}.` : 'This is the first push: the task becomes public.'}
      </p>
      {active.length > 0 && (
        <Alert
          className="mb-4"
          type={running ? 'info' : passed === active.length ? 'success' : blocked ? 'error' : 'warning'}
          showIcon
          message={
            running
              ? 'The tests are running…'
              : passed === active.length
                ? `All ${active.length} tests passed on this local copy`
                : `${passed} of ${active.length} tests passed on this local copy${blocked ? ': this task needs them all to pass before it is pushed' : ''}`
          }
          action={
            passed < active.length || running ? (
              <Button size="small" icon={<CaretRightOutlined />} loading={running || run.isPending} onClick={() => void runTests()}>
                Run tests
              </Button>
            ) : undefined
          }
        />
      )}
      <Form<PushForm> form={form} layout="vertical" onFinish={(values) => void submit(values)} initialValues={{ notes: '', keepPulled: false }}>
        <Form.Item name="notes" label="What changed?">
          <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} maxLength={1000} placeholder="Version note (optional)" autoFocus />
        </Form.Item>
        <Form.Item name="keepPulled" valuePropName="checked" style={{ marginBottom: 0 }}>
          <Checkbox>Keep it pulled to continue working on it (others cannot pull it meanwhile)</Checkbox>
        </Form.Item>
      </Form>
    </Modal>
  );
}
