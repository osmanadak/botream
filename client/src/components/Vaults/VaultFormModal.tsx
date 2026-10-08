import { useEffect } from 'react';
import { App, Form, Input, Modal } from 'antd';
import type { VaultDto } from '@task1/shared';
import { useVaultMutations } from '@/hooks/useVaults';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

interface VaultFormModalProps {
  open: boolean;
  /** Null creates a new vault. */
  vault: VaultDto | null;
  onClose: () => void;
  onSaved?: (vault: VaultDto) => void;
}

interface Values {
  name: string;
  description?: string;
}

export function VaultFormModal({ open, vault, onClose, onSaved }: VaultFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { create, update } = useVaultMutations();

  useEffect(() => {
    if (open) form.setFieldsValue({ name: vault?.name ?? '', description: vault?.description ?? '' });
  }, [open, vault, form]);

  const submit = async () => {
    const values = await form.validateFields();
    const request = { name: values.name.trim(), description: values.description?.trim() || null };
    try {
      const saved = vault ? await update.mutateAsync({ id: vault.id, request }) : await create.mutateAsync(request);
      message.success(vault ? t('Vault saved') : t('Vault {name} created', { name: saved.name }));
      onSaved?.(saved);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the vault')));
    }
  };

  return (
    <Modal
      title={vault ? t('Edit vault') : t('New vault')}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={vault ? t('Save') : t('Create')}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, whitespace: true, message: t('Enter a name') }, { max: 100 }]}>
          <Input placeholder={t('e.g. {example}', { example: t('Production') })} autoFocus />
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} placeholder={t('What these credentials are for')} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
