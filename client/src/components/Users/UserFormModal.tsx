import { useEffect } from 'react';
import { App, Form, Input, Modal, Select, Switch } from 'antd';
import type { RoleName, UserDto } from '@task1/shared';
import { useRoles, useUserMutations } from '@/hooks/useUsers';
import { getErrorMessage, toApiError } from '@/utils/apiError';
import { t } from '@/i18n';

interface UserFormValues {
  username: string;
  email: string;
  password?: string;
  firstName?: string;
  lastName?: string;
  role: RoleName;
  isActive: boolean;
}

interface UserFormModalProps {
  open: boolean;
  /** When set, the modal edits this user; otherwise it creates a new one. */
  user: UserDto | null;
  isSelf: boolean;
  onClose: () => void;
}

const PASSWORD_RULES = [
  { min: 8, message: t('At least 8 characters') },
  { pattern: /[A-Za-z]/, message: t('Must contain a letter') },
  { pattern: /\d/, message: t('Must contain a digit') },
];

export function UserFormModal({ open, user, isSelf, onClose }: UserFormModalProps) {
  const [form] = Form.useForm<UserFormValues>();
  const { message } = App.useApp();
  const { data: roles, isLoading: rolesLoading } = useRoles();
  const { create, update } = useUserMutations();
  const isEdit = user !== null;
  /** The directory keeps the password and decides the role (through the groups). */
  const isDirectory = user?.authSource === 'directory';

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    if (user) {
      form.setFieldsValue({
        username: user.username,
        email: user.email,
        firstName: user.firstName ?? undefined,
        lastName: user.lastName ?? undefined,
        role: user.role,
        isActive: user.isActive,
      });
    }
  }, [open, user, form]);

  const handleSubmit = async (values: UserFormValues) => {
    const common = {
      email: values.email,
      firstName: values.firstName?.trim() || null,
      lastName: values.lastName?.trim() || null,
      ...(isDirectory ? {} : { role: values.role }),
      isActive: values.isActive,
    };
    try {
      if (isEdit) {
        await update.mutateAsync({
          id: user.id,
          request: { ...common, ...(values.password ? { password: values.password } : {}) },
        });
        message.success(t('User updated'));
      } else {
        await create.mutateAsync({ ...common, role: values.role, username: values.username, password: values.password ?? '' });
        message.success(t('User created'));
      }
      onClose();
    } catch (error) {
      // Map server-side field errors onto the form; show anything else as a toast.
      const issues = toApiError(error)?.issues ?? [];
      const fieldNames = new Set(Object.keys(form.getFieldsValue(true)));
      const fieldIssues = issues.filter((issue) => fieldNames.has(issue.path));
      if (fieldIssues.length > 0) {
        form.setFields(fieldIssues.map((issue) => ({ name: issue.path as keyof UserFormValues, errors: [t(issue.message)] })));
      } else {
        message.error(getErrorMessage(error));
      }
    }
  };

  return (
    <Modal
      open={open}
      title={isEdit ? t('Edit user: {name}', { name: user.username }) : t('New user')}
      okText={isEdit ? t('Save') : t('Create')}
      onOk={() => form.submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" onFinish={handleSubmit} initialValues={{ role: 'Developer', isActive: true }}>
        <Form.Item
          name="username"
          label={t('Username')}
          rules={[
            { required: true, message: t('Username is required') },
            { min: 3, message: t('At least 3 characters') },
            { pattern: /^[A-Za-z0-9._-]+$/, message: t('Letters, digits, ".", "_" and "-" only') },
          ]}
        >
          <Input disabled={isEdit} autoComplete="off" />
        </Form.Item>
        <Form.Item
          name="email"
          label={t('Email')}
          rules={[
            { required: true, message: t('Email is required') },
            { type: 'email', message: t('Enter a valid email') },
          ]}
        >
          <Input autoComplete="off" />
        </Form.Item>
        <div className="flex gap-4">
          <Form.Item name="firstName" label={t('First name')} className="flex-1">
            <Input />
          </Form.Item>
          <Form.Item name="lastName" label={t('Last name')} className="flex-1">
            <Input />
          </Form.Item>
        </div>
        {isDirectory ? (
          <p style={{ color: '#475467', fontSize: 13 }}>
            {t(
              'This is a directory account: it signs in with its Active Directory / LDAP password, and its role follows its directory groups at every sign-in (Settings → Directory). Deactivate it here to keep it out of Botream.',
            )}
          </p>
        ) : (
          <Form.Item
            name="password"
            label={isEdit ? t('New password') : t('Password')}
            extra={isEdit ? t('Leave blank to keep the current password. Changing it signs the user out everywhere.') : undefined}
            rules={isEdit ? PASSWORD_RULES : [{ required: true, message: t('Password is required') }, ...PASSWORD_RULES]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        )}
        <div className="flex gap-4">
          <Form.Item name="role" label={t('Role')} className="flex-1" rules={[{ required: true }]}>
            <Select
              loading={rolesLoading}
              disabled={isSelf || isDirectory}
              options={roles?.map((role) => ({ value: role.name, label: role.name, title: role.description ?? '' }))}
            />
          </Form.Item>
          <Form.Item name="isActive" label={t('Active')} valuePropName="checked">
            <Switch disabled={isSelf} />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
}
