import { useEffect, useState } from 'react';
import { Alert, App, Button, Divider, Form, Input, InputNumber, Modal, Radio, Switch, Upload } from 'antd';
import { ApiOutlined, DeleteOutlined, SafetyCertificateOutlined, UploadOutlined } from '@ant-design/icons';
import type { CyberArkSettingsInput, CyberArkTestResult, VaultDto, VaultType } from '@botream/shared';
import { useVaultMutations } from '@/hooks/useVaults';
import { getErrorMessage } from '@/utils/apiError';
import { t } from '@/i18n';
import { CertificateSummary, CyberArkTestResultAlert, certificateFileToPem, fileToBase64 } from './CyberArkParts';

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
  type: VaultType;
  ccpUrl?: string;
  appId?: string;
  verifyTls?: boolean;
  timeoutSeconds?: number | null;
  connectionTimeout?: number | null;
  /** PEM of a new CA certificate; empty keeps the installed one. */
  caCertificate?: string;
  pfxPassword?: string;
  testSafe?: string;
  testObject?: string;
}

/**
 * Creates or edits a vault. A CyberArk vault holds the connection to the Central Credential
 * Provider; its certificates are write-only (the server only tells their subject and expiry).
 */
export function VaultFormModal({ open, vault, onClose, onSaved }: VaultFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { create, update, testConnection } = useVaultMutations();
  const type = Form.useWatch('type', form) ?? vault?.type ?? 'botream';
  const [pfx, setPfx] = useState<{ base64: string; fileName: string } | null>(null);
  const [removeClientCertificate, setRemoveClientCertificate] = useState(false);
  const [removeCaCertificate, setRemoveCaCertificate] = useState(false);
  const [testResult, setTestResult] = useState<CyberArkTestResult | null>(null);

  const installed = vault?.cyberArk ?? null;
  const typeLocked = vault !== null && vault.credentialCount > 0;

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      name: vault?.name ?? '',
      description: vault?.description ?? '',
      type: vault?.type ?? 'botream',
      ccpUrl: installed?.ccpUrl ?? '',
      appId: installed?.appId ?? '',
      verifyTls: installed?.verifyTls ?? true,
      timeoutSeconds: installed?.timeoutSeconds ?? 30,
      connectionTimeout: installed?.connectionTimeout ?? null,
      caCertificate: '',
      pfxPassword: '',
      testSafe: '',
      testObject: '',
    });
    setPfx(null);
    setRemoveClientCertificate(false);
    setRemoveCaCertificate(false);
    setTestResult(null);
  }, [open, vault, installed, form]);

  const cyberArkInput = (values: Values): CyberArkSettingsInput => ({
    ccpUrl: values.ccpUrl?.trim() ?? '',
    appId: values.appId?.trim() ?? '',
    verifyTls: values.verifyTls ?? true,
    timeoutSeconds: values.timeoutSeconds ?? 30,
    connectionTimeout: values.connectionTimeout ?? null,
    ...(pfx ? { clientCertificate: { pfxBase64: pfx.base64, password: values.pfxPassword ?? '' } } : removeClientCertificate ? { clientCertificate: null } : {}),
    ...(values.caCertificate?.trim() ? { caCertificate: values.caCertificate.trim() } : removeCaCertificate ? { caCertificate: null } : {}),
  });

  const submit = async () => {
    const values = await form.validateFields(['name', 'description', 'type', 'ccpUrl', 'appId', 'verifyTls', 'timeoutSeconds', 'connectionTimeout', 'caCertificate', 'pfxPassword']);
    const common = { name: values.name.trim(), description: values.description?.trim() || null };
    const cyberArk = values.type === 'cyberark' ? { cyberArk: cyberArkInput(values) } : {};
    try {
      const saved = vault
        ? await update.mutateAsync({ id: vault.id, request: { ...common, ...(values.type !== vault.type ? { type: values.type } : {}), ...cyberArk } })
        : await create.mutateAsync({ ...common, type: values.type, ...cyberArk });
      message.success(vault ? t('Vault saved') : t('Vault {name} created', { name: saved.name }));
      onSaved?.(saved);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the vault')));
    }
  };

  const runTest = async () => {
    const values = await form.validateFields(['ccpUrl', 'appId', 'verifyTls', 'timeoutSeconds', 'connectionTimeout', 'caCertificate', 'pfxPassword', 'testSafe', 'testObject']);
    setTestResult(null);
    try {
      const result = await testConnection.mutateAsync({
        ...(vault?.type === 'cyberark' ? { vaultId: vault.id } : {}),
        cyberArk: cyberArkInput(values),
        lookup: { safe: values.testSafe?.trim() ?? '', object: values.testObject?.trim() ?? '' },
      });
      setTestResult(result);
    } catch (error) {
      message.error(getErrorMessage(error, t('The test could not run')));
    }
  };

  const clientCertificate = pfx ? null : removeClientCertificate ? null : (installed?.clientCertificate ?? null);
  const caCertificate = removeCaCertificate ? null : (installed?.caCertificate ?? null);

  return (
    <Modal
      title={vault ? t('Edit vault') : t('New vault')}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={vault ? t('Save') : t('Create')}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      width={type === 'cyberark' ? 680 : 520}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2" autoComplete="off">
        <Form.Item
          name="type"
          label={t('Where the passwords are kept')}
          extra={typeLocked ? t('The type cannot change while the vault has credentials.') : undefined}
        >
          <Radio.Group
            disabled={typeLocked}
            optionType="button"
            buttonStyle="solid"
            options={[
              { value: 'botream', label: t('Botream (encrypted here)') },
              { value: 'cyberark', label: 'CyberArk' },
            ]}
          />
        </Form.Item>
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, whitespace: true, message: t('Enter a name') }, { max: 100 }]}>
          <Input placeholder={t('e.g. {example}', { example: t('Production') })} autoFocus />
        </Form.Item>
        <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
          <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} placeholder={t('What these credentials are for')} />
        </Form.Item>

        {type === 'cyberark' && (
          <>
            <Alert
              type="info"
              showIcon
              className="mb-4"
              message={t('Passwords stay in CyberArk. The Botream server fetches them from the Central Credential Provider each time a task needs one; agents never connect to CyberArk.')}
            />
            <Form.Item
              name="ccpUrl"
              label={t('Central Credential Provider address')}
              extra={t('/AIMWebService/api/Accounts is added to it.')}
              rules={[
                { required: true, whitespace: true, message: t('Enter the address of the Central Credential Provider') },
                { pattern: /^https:\/\/\S+$/i, message: t('Enter an https:// address') },
                { max: 500 },
              ]}
            >
              <Input placeholder="https://ccp.company.local" />
            </Form.Item>
            <Form.Item name="appId" label={t('Application ID')} rules={[{ required: true, whitespace: true, message: t('Enter the Application ID') }, { max: 200 }]}>
              <Input placeholder={t('e.g. {example}', { example: 'Botream' })} />
            </Form.Item>

            <Form.Item label={t('Client certificate (optional)')} extra={t('The PFX (.pfx, .p12) set for the application in CyberArk, with its private key.')}>
              <div className="flex flex-col gap-2">
                {clientCertificate && (
                  <div className="flex items-center gap-2">
                    <SafetyCertificateOutlined />
                    <span className="flex-1">
                      {t('Installed:')} <CertificateSummary certificate={clientCertificate} />
                    </span>
                    <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => setRemoveClientCertificate(true)}>
                      {t('Remove')}
                    </Button>
                  </div>
                )}
                {pfx && (
                  <div className="flex items-center gap-2">
                    <SafetyCertificateOutlined />
                    <span className="flex-1">{t('New: {name}', { name: pfx.fileName })}</span>
                    <Button size="small" type="text" icon={<DeleteOutlined />} onClick={() => setPfx(null)} aria-label={t('Remove')} />
                  </div>
                )}
                <Upload
                  accept=".pfx,.p12"
                  showUploadList={false}
                  beforeUpload={(file) => {
                    void fileToBase64(file).then((base64) => setPfx({ base64, fileName: file.name }));
                    return false;
                  }}
                >
                  <Button icon={<UploadOutlined />}>{clientCertificate || pfx ? t('Replace certificate') : t('Upload certificate')}</Button>
                </Upload>
              </div>
            </Form.Item>
            {pfx && (
              <Form.Item name="pfxPassword" label={t('Certificate password')}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            )}

            <div className="flex flex-wrap gap-x-6">
              <Form.Item name="verifyTls" label={t('Verify the TLS certificate')} valuePropName="checked" extra={t('Turn off only for testing.')}>
                <Switch />
              </Form.Item>
              <Form.Item name="timeoutSeconds" label={t('Timeout (seconds)')} rules={[{ required: true, message: t('Enter the timeout') }]}>
                <InputNumber min={1} max={300} style={{ width: 120 }} />
              </Form.Item>
              <Form.Item name="connectionTimeout" label={t('Vault connection timeout (seconds)')} tooltip={t("CCP's ConnectionTimeout: how long the provider waits for the CyberArk Vault. Empty uses the provider's default.")}>
                <InputNumber min={1} max={600} style={{ width: 120 }} />
              </Form.Item>
            </div>

            <Form.Item
              name="caCertificate"
              label={t('CA certificate (optional)')}
              extra={caCertificate ? undefined : t("For an internal CA: the PEM of the certificate that signed the provider's certificate.")}
            >
              <Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder="-----BEGIN CERTIFICATE-----" style={{ fontFamily: 'monospace', fontSize: 12 }} />
            </Form.Item>
            <div className="-mt-3 mb-4 flex flex-wrap items-center gap-2">
              <Upload
                accept=".pem,.crt,.cer"
                showUploadList={false}
                beforeUpload={(file) => {
                  void certificateFileToPem(file).then((pem) => form.setFieldValue('caCertificate', pem));
                  return false;
                }}
              >
                <Button size="small" icon={<UploadOutlined />}>
                  {t('Load from file')}
                </Button>
              </Upload>
              {caCertificate && (
                <>
                  <span className="flex-1">
                    {t('Installed:')} <CertificateSummary certificate={caCertificate} />
                  </span>
                  <Button size="small" type="text" danger icon={<DeleteOutlined />} onClick={() => setRemoveCaCertificate(true)}>
                    {t('Remove')}
                  </Button>
                </>
              )}
            </div>

            <Divider plain orientation="left" style={{ marginTop: 4 }}>
              {t('Test connection')}
            </Divider>
            <p style={{ marginTop: -8, opacity: 0.75 }}>{t('Enter an account the application may read. Only its username is shown, never the password.')}</p>
            <div className="flex flex-wrap items-start gap-2">
              <Form.Item name="testSafe" rules={[{ required: true, whitespace: true, message: t('Enter the safe') }]} style={{ marginBottom: 8 }}>
                <Input placeholder={t('Safe')} style={{ width: 180 }} />
              </Form.Item>
              <Form.Item name="testObject" rules={[{ required: true, whitespace: true, message: t('Enter the object') }]} style={{ marginBottom: 8 }}>
                <Input placeholder={t('Object (account name)')} style={{ width: 220 }} />
              </Form.Item>
              <Button icon={<ApiOutlined />} loading={testConnection.isPending} onClick={() => void runTest()}>
                {t('Test connection')}
              </Button>
            </div>
            {testResult && <CyberArkTestResultAlert result={testResult} />}
          </>
        )}
      </Form>
    </Modal>
  );
}
