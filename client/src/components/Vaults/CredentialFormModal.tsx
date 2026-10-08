import { useEffect } from 'react';
import { Alert, App, Form, Input, Modal } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import type { CredentialDto } from '@task1/shared';
import { useVaultMutations } from '@/hooks/useVaults';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';

interface CredentialFormModalProps {
  open: boolean;
  vaultId: number;
  /** Null creates a new credential. */
  credential: CredentialDto | null;
  onClose: () => void;
}

interface Values {
  name: string;
  username?: string;
  password?: string;
  description?: string;
}

/** The password is write-only: it is never loaded back; leaving it empty keeps the stored one. */
export function CredentialFormModal({ open, vaultId, credential, onClose }: CredentialFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { createCredential, updateCredential } = useVaultMutations();

  useEffect(() => {
    if (open) {
      form.setFieldsValue({ name: credential?.name ?? '', username: credential?.username ?? '', password: '', description: credential?.description ?? '' });
    }
  }, [open, credential, form]);

  const submit = async () => {
    const values = await form.validateFields();
    const common = { name: values.name.trim(), username: values.username?.trim() || null, description: values.description?.trim() || null };
    try {
      if (credential) {
        await updateCredential.mutateAsync({ id: credential.id, request: { ...common, ...(values.password ? { password: values.password } : {}) } });
        message.success(t('Credential saved'));
      } else {
        await createCredential.mutateAsync({ vaultId, request: { ...common, password: values.password ?? '' } });
        message.success(t('Credential {name} created', { name: common.name }));
      }
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the credential')));
    }
  };

  return (
    <Modal
      title={credential ? t('Edit credential') : t('New credential')}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={credential ? t('Save') : t('Create')}
      okButtonProps={{ loading: createCredential.isPending || updateCredential.isPending }}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2" autoComplete="off">
        <Form.Item
          name="name"
          label={t('Name')}
          extra={t('Tasks refer to the credential by this name.')}
          rules={[{ required: true, whitespace: true, message: t('Enter a name') }, { max: 100 }, { pattern: /^[^"`]+$/, message: t('Quotes and backticks are not allowed') }]}
        >
          <Input placeholder={t('e.g. {example}', { example: 'ERP Bot' })} autoFocus />
        </Form.Item>
        <Form.Item name="username" label={t('Username')} rules={[{ max: 255 }]}>
          <Input placeholder={t('e.g. {example}', { example: 'erp.bot' })} autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="password"
          label={t('Password')}
          rules={credential ? [{ max: 500 }] : [{ required: true, message: t('Enter the password') }, { max: 500 }]}
        >
          <Input.Password
            prefix={<LockOutlined />}
            placeholder={credential ? t('Leave empty to keep the current password') : t('Password')}
            autoComplete="new-password"
          />
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} />
        </Form.Item>
      </Form>
      <Alert
        type="info"
        showIcon
        message={t('Passwords are encrypted and can never be viewed again, only replaced. Agents receive them only while running a task that uses them.')}
      />
    </Modal>
  );
}
