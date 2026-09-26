import { useEffect } from 'react';
import { Alert, App, Form, Input, Modal } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import type { CredentialDto } from '@task1/shared';
import { useVaultMutations } from '@/hooks/useVaults';
import { getErrorMessage } from '@/utils/apiError';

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
        message.success('Credential saved');
      } else {
        await createCredential.mutateAsync({ vaultId, request: { ...common, password: values.password ?? '' } });
        message.success(`Credential ${common.name} created`);
      }
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not save the credential'));
    }
  };

  return (
    <Modal
      title={credential ? 'Edit credential' : 'New credential'}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={credential ? 'Save' : 'Create'}
      okButtonProps={{ loading: createCredential.isPending || updateCredential.isPending }}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2" autoComplete="off">
        <Form.Item
          name="name"
          label="Name"
          extra="Tasks refer to the credential by this name."
          rules={[{ required: true, whitespace: true, message: 'Enter a name' }, { max: 100 }, { pattern: /^[^"`]+$/, message: 'Quotes and backticks are not allowed' }]}
        >
          <Input placeholder="e.g. ERP Bot" autoFocus />
        </Form.Item>
        <Form.Item name="username" label="Username" rules={[{ max: 255 }]}>
          <Input placeholder="e.g. erp.bot" autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="password"
          label="Password"
          rules={credential ? [{ max: 500 }] : [{ required: true, message: 'Enter the password' }, { max: 500 }]}
        >
          <Input.Password
            prefix={<LockOutlined />}
            placeholder={credential ? 'Leave empty to keep the current password' : 'Password'}
            autoComplete="new-password"
          />
        </Form.Item>
        <Form.Item name="description" label="Description" rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} />
        </Form.Item>
      </Form>
      <Alert
        type="info"
        showIcon
        message="Passwords are encrypted and can never be viewed again, only replaced. Agents receive them only while running a task that uses them."
      />
    </Modal>
  );
}
