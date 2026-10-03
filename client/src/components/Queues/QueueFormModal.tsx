import { useEffect } from 'react';
import { App, Form, Input, InputNumber, Modal } from 'antd';
import type { WorkQueueDto } from '@task1/shared';
import { useQueueMutations } from '@/hooks/useQueues';
import { getErrorMessage } from '@/utils/apiError';

interface Values {
  name: string;
  description?: string;
  maxRetries: number;
}

interface QueueFormModalProps {
  open: boolean;
  /** Null creates a new queue. */
  queue: WorkQueueDto | null;
  onClose: () => void;
}

export function QueueFormModal({ open, queue, onClose }: QueueFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { create, update } = useQueueMutations();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ name: queue?.name ?? '', description: queue?.description ?? '', maxRetries: queue?.maxRetries ?? 0 });
  }, [open, queue, form]);

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (queue) await update.mutateAsync({ id: queue.id, request: values });
      else await create.mutateAsync(values);
      message.success(queue ? `${values.name} saved` : `${values.name} created`);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      open={open}
      title={queue ? 'Edit queue' : 'New queue'}
      okText={queue ? 'Save' : 'Create'}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" className="mt-4">
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the queue a name' }, { max: 100 }]} extra="Tasks refer to the queue by this name (queue --queue:Invoices).">
          <Input placeholder="Invoices" autoFocus />
        </Form.Item>
        <Form.Item name="description" label="Description" rules={[{ max: 500 }]}>
          <Input.TextArea rows={2} placeholder="What the items are and which task processes them" />
        </Form.Item>
        <Form.Item
          name="maxRetries"
          label="Retries"
          rules={[{ required: true }]}
          extra="How many times a failed item goes back to the queue before it stays failed (0: never)."
        >
          <InputNumber min={0} max={100} className="w-32" />
        </Form.Item>
      </Form>
    </Modal>
  );
}
