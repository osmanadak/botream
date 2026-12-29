import { useEffect } from 'react';
import { App, Form, Input, Modal, Select } from 'antd';
import { GLOBAL_VALUE_TYPES, humanizeIdentifier, type GlobalValueDto, type GlobalValueType } from '@botream/shared';
import { TypedValueInput } from '@/components/Variables/values/TypedValueInput';
import { useGlobalValueMutations } from '@/hooks/useGlobalValues';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

interface Values {
  name: string;
  type: GlobalValueType;
  value?: string;
  description?: string;
}

interface GlobalValueFormModalProps {
  open: boolean;
  /** Null creates a new value. */
  global: GlobalValueDto | null;
  onClose: () => void;
}

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A sensible start when the type changes, so the value editor never shows text that does not fit. */
const EMPTY_VALUE: Record<GlobalValueType, string | undefined> = {
  string: undefined,
  number: '0',
  boolean: 'false',
  datetime: 'now',
  list: '[]',
  dictionary: '{}',
  record: '{}',
  datatable: '{"columns": [], "rows": []}',
};

export function GlobalValueFormModal({ open, global, onClose }: GlobalValueFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { create, update } = useGlobalValueMutations();
  const type = Form.useWatch('type', form) ?? 'string';
  const name = Form.useWatch('name', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({ name: global?.name ?? '', type: global?.type ?? 'string', value: global?.value, description: global?.description ?? '' });
  }, [open, global, form]);

  const submit = async () => {
    const values = await form.validateFields();
    const request = { name: values.name.trim(), type: values.type, value: values.value ?? '', description: values.description?.trim() ?? '' };
    try {
      if (global) await update.mutateAsync({ id: global.id, request });
      else await create.mutateAsync(request);
      message.success(global ? t('{name} saved', { name: request.name }) : t('{name} created', { name: request.name }));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const reference = name && NAME_PATTERN.test(name.trim()) ? `$Global.${name.trim()}$` : '$Global.Name$';
  return (
    <Modal
      open={open}
      title={global ? t('Edit global value') : t('New global value')}
      okText={global ? t('Save') : t('Create')}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
      width={560}
    >
      <Form form={form} layout="vertical" className="mt-4">
        <Form.Item
          name="name"
          label={t('Name')}
          rules={[
            { required: true, message: t('Give the value a name') },
            { max: 100 },
            { pattern: NAME_PATTERN, message: t('Letters, digits and underscores, not starting with a digit') },
          ]}
          extra={
            <>
              {t('Tasks read it as')} <code>{reference}</code>.{global && ` ${t('Renaming it breaks the tasks that use the old name.')}`}
            </>
          }
        >
          <Input placeholder="InvoiceFolder" autoFocus />
        </Form.Item>
        <Form.Item name="type" label={t('Type')} rules={[{ required: true }]}>
          <Select
            options={GLOBAL_VALUE_TYPES.map((value) => ({ value, label: humanizeIdentifier(value) }))}
            onChange={(next: GlobalValueType) => form.setFieldValue('value', EMPTY_VALUE[next])}
            className="w-48"
          />
        </Form.Item>
        <Form.Item label={t('Value')} required={type !== 'string'}>
          <Form.Item name="value" noStyle>
            <ValueField type={type} />
          </Form.Item>
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea rows={2} placeholder={t('What it is for and which tasks use it')} />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** Form.Item passes value and onChange; the editor follows the chosen type. */
function ValueField({ type, value, onChange }: { type: GlobalValueType; value?: string; onChange?: (value: string | undefined) => void }) {
  return <TypedValueInput key={type} type={type} value={value} onChange={(next) => onChange?.(next)} variables={[]} allowVariables={false} />;
}
