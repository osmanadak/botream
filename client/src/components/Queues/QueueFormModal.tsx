import { useEffect } from 'react';
import { App, Form, Input, InputNumber, Modal } from 'antd';
import type { WorkQueueDto } from '@botream/shared';
import { useQueueMutations } from '@/hooks/useQueues';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

interface Values {
  name: string;
  description?: string;
  maxRetries: number;
  /** Empty: items have no deadline unless they bring one. */
  slaMinutes?: number | null;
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
    form.setFieldsValue({ name: queue?.name ?? '', description: queue?.description ?? '', maxRetries: queue?.maxRetries ?? 0, slaMinutes: queue?.slaMinutes ?? null });
  }, [open, queue, form]);

  const submit = async () => {
    const fields = await form.validateFields();
    const values = { ...fields, slaMinutes: fields.slaMinutes ?? null };
    try {
      if (queue) await update.mutateAsync({ id: queue.id, request: values });
      else await create.mutateAsync(values);
      message.success(queue ? t('{name} saved', { name: values.name }) : t('{name} created', { name: values.name }));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      open={open}
      title={queue ? t('Edit queue') : t('New queue')}
      okText={queue ? t('Save') : t('Create')}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" className="mt-4">
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, message: t('Give the queue a name') }, { max: 100 }]} extra={t('Tasks refer to the queue by this name ({example}).', { example: 'queue --queue:Invoices' })}>
          <Input placeholder="Invoices" autoFocus />
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea rows={2} placeholder={t('What the items are and which task processes them')} />
        </Form.Item>
        <Form.Item
          name="maxRetries"
          label={t('Retries')}
          rules={[{ required: true }]}
          extra={t('How many times a failed item goes back to the queue before it stays failed (0: never).')}
        >
          <InputNumber min={0} max={100} className="w-32" />
        </Form.Item>
        <Form.Item
          name="slaMinutes"
          label={t('Deadline (SLA)')}
          extra={t('Items must be done this long after they are added; among items of the same priority the earliest deadline goes first. An item can bring its own (queue --action:add --due). Empty: no deadline.')}
        >
          <InputNumber min={1} max={525_600} precision={0} className="w-48" addonAfter={t('minutes')} placeholder={t('None')} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
