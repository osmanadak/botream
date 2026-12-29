import { useEffect, useState } from 'react';
import { Alert, App, Button, Form, Input, Modal, Radio } from 'antd';
import { ApiOutlined, LockOutlined } from '@ant-design/icons';
import type { CredentialDto, CyberArkLookupInput, CyberArkTestResult, VaultType } from '@botream/shared';
import { useVaultMutations } from '@/hooks/useVaults';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';
import { CyberArkTestResultAlert } from './CyberArkParts';

interface CredentialFormModalProps {
  open: boolean;
  vaultId: number;
  /** A CyberArk vault's credentials say where CyberArk finds the account instead of a password. */
  vaultType: VaultType;
  /** Null creates a new credential. */
  credential: CredentialDto | null;
  onClose: () => void;
}

interface Values {
  name: string;
  username?: string;
  password?: string;
  description?: string;
  lookupMode?: 'object' | 'query';
  safe?: string;
  folder?: string;
  object?: string;
  query?: string;
}

/** The password is write-only: it is never loaded back; leaving it empty keeps the stored one. */
export function CredentialFormModal({ open, vaultId, vaultType, credential, onClose }: CredentialFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { createCredential, updateCredential, testCredential } = useVaultMutations();
  const cyberArk = vaultType === 'cyberark';
  const lookupMode = Form.useWatch('lookupMode', form) ?? 'object';
  const [testResult, setTestResult] = useState<CyberArkTestResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const lookup = credential?.cyberArk ?? null;
    form.setFieldsValue({
      name: credential?.name ?? '',
      username: credential?.username ?? '',
      password: '',
      description: credential?.description ?? '',
      lookupMode: lookup?.query ? 'query' : 'object',
      safe: lookup?.safe ?? '',
      folder: lookup?.folder ?? '',
      object: lookup?.object ?? '',
      query: lookup?.query ?? '',
    });
    setTestResult(null);
  }, [open, credential, form]);

  const lookupOf = (values: Values): CyberArkLookupInput =>
    values.lookupMode === 'query'
      ? { query: values.query?.trim() ?? '' }
      : { safe: values.safe?.trim() ?? '', folder: values.folder?.trim() || null, object: values.object?.trim() ?? '' };

  const submit = async () => {
    const values = await form.validateFields();
    const common = { name: values.name.trim(), username: values.username?.trim() || null, description: values.description?.trim() || null };
    try {
      if (cyberArk) {
        const request = { ...common, cyberArk: lookupOf(values) };
        if (credential) await updateCredential.mutateAsync({ id: credential.id, request });
        else await createCredential.mutateAsync({ vaultId, request });
      } else if (credential) {
        await updateCredential.mutateAsync({ id: credential.id, request: { ...common, ...(values.password ? { password: values.password } : {}) } });
      } else {
        await createCredential.mutateAsync({ vaultId, request: { ...common, password: values.password ?? '' } });
      }
      message.success(credential ? t('Credential saved') : t('Credential {name} created', { name: common.name }));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the credential')));
    }
  };

  const runTest = async () => {
    const values = await form.validateFields(['username', 'lookupMode', 'safe', 'folder', 'object', 'query']);
    setTestResult(null);
    try {
      setTestResult(await testCredential.mutateAsync({ vaultId, request: { username: values.username?.trim() || null, lookup: lookupOf(values) } }));
    } catch (error) {
      message.error(getErrorMessage(error, t('The test could not run')));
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

        {cyberArk ? (
          <>
            <Form.Item name="lookupMode" label={t('How CyberArk finds the account')}>
              <Radio.Group
                optionType="button"
                options={[
                  { value: 'object', label: t('Safe and object') },
                  { value: 'query', label: t('Query') },
                ]}
              />
            </Form.Item>
            {lookupMode === 'query' ? (
              <Form.Item
                name="query"
                label={t('Query')}
                extra={t('CCP query syntax, e.g. {example}', { example: 'Safe=RPA;UserName=svc_rpa' })}
                rules={[{ required: true, whitespace: true, message: t('Enter the query') }, { max: 1000 }]}
              >
                <Input placeholder="Safe=RPA;UserName=svc_rpa" />
              </Form.Item>
            ) : (
              <div className="flex flex-wrap gap-x-3">
                <Form.Item name="safe" label={t('Safe')} rules={[{ required: true, whitespace: true, message: t('Enter the safe') }, { max: 100 }]} className="min-w-40 flex-1">
                  <Input placeholder="RPA" />
                </Form.Item>
                <Form.Item name="folder" label={t('Folder')} rules={[{ max: 255 }]} className="min-w-28" style={{ width: 120 }}>
                  <Input placeholder="Root" />
                </Form.Item>
                <Form.Item name="object" label={t('Object (account name)')} rules={[{ required: true, whitespace: true, message: t('Enter the object') }, { max: 255 }]} className="min-w-40 flex-1">
                  <Input placeholder="Operating System-WinDomain-svc_rpa" />
                </Form.Item>
              </div>
            )}
            <Form.Item name="username" label={t('Username')} extra={t('Leave empty to use the username CyberArk returns.')} rules={[{ max: 255 }]}>
              <Input placeholder={t('From CyberArk')} autoComplete="off" />
            </Form.Item>
            <div className="mb-4 flex flex-col gap-2">
              <div>
                <Button icon={<ApiOutlined />} loading={testCredential.isPending} onClick={() => void runTest()}>
                  {t('Test')}
                </Button>
              </div>
              {testResult && <CyberArkTestResultAlert result={testResult} />}
            </div>
          </>
        ) : (
          <>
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
          </>
        )}
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} />
        </Form.Item>
      </Form>
      <Alert
        type="info"
        showIcon
        message={
          cyberArk
            ? t('The password stays in CyberArk. The Botream server fetches it each time a task uses this credential and gives it only to the agent running that task.')
            : t('Passwords are encrypted and can never be viewed again, only replaced. Agents receive them only while running a task that uses them.')
        }
      />
    </Modal>
  );
}
