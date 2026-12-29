import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Button, Checkbox, Descriptions, Form, Input, InputNumber, Result, Steps, Typography } from 'antd';
import { CheckCircleFilled, DatabaseOutlined, LoadingOutlined, UserOutlined } from '@ant-design/icons';
import type { CompleteSetupResponse, DatabaseCheck, DatabaseConnectionInput, PreparedDatabase } from '@botream/shared';
import { BrandMark } from '@/components/Common/BrandMark';
import { setupService } from '@/services/setupService';
import { LanguageSelect } from '@/components/Common/LanguageSelect';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

interface AdminValues {
  username: string;
  email: string;
  password: string;
  confirm: string;
}

const DEFAULT_CONNECTION: DatabaseConnectionInput = {
  host: 'localhost',
  port: 1433,
  database: 'Botream',
  username: 'sa',
  password: '',
  trustServerCertificate: true,
};

function Card({ children }: { children: ReactNode }) {
  return (
    <div
      className="rounded-2xl px-8 py-8"
      style={{ background: palette.surface, border: `1px solid ${palette.border}`, boxShadow: '0 12px 32px rgba(16,24,40,0.06)' }}
    >
      {children}
    </div>
  );
}

/** Opens the normal server once it has taken over from setup (a few seconds). */
async function openBotream(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (!(await setupService.status()).setupRequired) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  window.location.assign('/login');
}

/**
 * First-run setup wizard, shown instead of the app until the server is configured: SQL Server
 * connection, first administrator, then the keys to note down. Only works in a browser on the
 * server itself (the server refuses setup requests from the network).
 */
export default function SetupPage({ fromThisMachine, preparedDatabase }: { fromThisMachine: boolean; preparedDatabase: PreparedDatabase | null }) {
  const [step, setStep] = useState(0);
  const [connectionForm] = Form.useForm<DatabaseConnectionInput>();
  const [adminForm] = Form.useForm<AdminValues>();
  const [check, setCheck] = useState<DatabaseCheck | null>(null);
  /** Connection values the successful check was made with (a change needs a new check). */
  const [checkedWith, setCheckedWith] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [keepUsers, setKeepUsers] = useState(true);
  const [encryptionKey, setEncryptionKey] = useState('');
  const [finishing, setFinishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CompleteSetupResponse | null>(null);
  const [opening, setOpening] = useState(false);
  /** The server installer already connected Botream to SQL Server: only confirm it. */
  const [usePrepared, setUsePrepared] = useState(preparedDatabase !== null);
  const [preparedCheck, setPreparedCheck] = useState<DatabaseCheck | null>(null);
  // Re-render on every edit: a successful test only counts for the values it was made with.
  Form.useWatch([], connectionForm);

  useEffect(() => {
    if (!fromThisMachine || !usePrepared || preparedCheck) return;
    setTesting(true);
    setupService
      .testPreparedDatabase()
      .then(setPreparedCheck)
      .catch((caught: unknown) => setError(getErrorMessage(caught, t('The prepared connection could not be tested'))))
      .finally(() => setTesting(false));
  }, [fromThisMachine, usePrepared, preparedCheck]);

  if (!fromThisMachine) {
    return (
      <Shell>
        <Card>
          <Result
            status="info"
            title={t('Botream is not set up yet')}
            subTitle={t('For security, the first-run setup only works in a browser on the server itself. Open {url} there.', { url: `http://localhost:${window.location.port || '80'}` })}
          />
        </Card>
      </Shell>
    );
  }

  const connection = () => connectionForm.getFieldsValue(true) as DatabaseConnectionInput;
  const fingerprint = (value: DatabaseConnectionInput) => JSON.stringify(value);
  const checkIsCurrent = usePrepared ? preparedCheck?.ok === true : check?.ok === true && checkedWith === fingerprint(connection());
  const activeCheck = usePrepared ? preparedCheck : check;
  const existingUsers = checkIsCurrent && activeCheck !== null && activeCheck.hasBotreamData && activeCheck.userCount > 0;

  const testConnection = async () => {
    await connectionForm.validateFields();
    const values = connection();
    setTesting(true);
    setError(null);
    try {
      const outcome = await setupService.testDatabase(values);
      setCheck(outcome);
      setCheckedWith(outcome.ok ? fingerprint(values) : null);
    } catch (caught) {
      setError(getErrorMessage(caught, t('The connection could not be tested')));
    } finally {
      setTesting(false);
    }
  };

  const finish = async () => {
    const useExisting = existingUsers && keepUsers;
    let admin: AdminValues | undefined;
    if (!useExisting) admin = await adminForm.validateFields();
    setFinishing(true);
    setError(null);
    try {
      setResult(
        await setupService.complete({
          // Omitted: the server uses the connection the installer prepared.
          ...(usePrepared ? {} : { database: connection() }),
          ...(admin ? { admin: { username: admin.username, email: admin.email, password: admin.password } } : {}),
          encryptionKey: encryptionKey.trim(),
        }),
      );
      setStep(2);
    } catch (caught) {
      setError(getErrorMessage(caught, t('Setup failed')));
    } finally {
      setFinishing(false);
    }
  };

  return (
    <Shell>
      <Steps
        size="small"
        current={step}
        className="mb-6"
        items={[
          { title: t('Database'), icon: <DatabaseOutlined /> },
          { title: t('Administrator'), icon: <UserOutlined /> },
          { title: t('Done'), icon: <CheckCircleFilled /> },
        ]}
      />
      {error && <Alert type="error" showIcon message={error} className="mb-4" closable onClose={() => setError(null)} />}

      {step === 0 && usePrepared && preparedDatabase && (
        <Card>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650, color: palette.textStrong }}>{t('Database')}</h1>
          <p style={{ margin: '6px 0 22px', color: palette.textMuted }}>{t('The installer already connected Botream to SQL Server.')}</p>
          <Descriptions
            column={1}
            size="small"
            bordered
            className="mb-4"
            items={[
              { key: 'server', label: t('Server'), children: `${preparedDatabase.host}:${preparedDatabase.port}` },
              { key: 'database', label: t('Database'), children: preparedDatabase.database },
              { key: 'login', label: t('SQL login'), children: preparedDatabase.username },
            ]}
          />
          {testing && !preparedCheck && <Alert type="info" showIcon icon={<LoadingOutlined />} className="mb-4" message={t('Checking the connection…')} />}
          {preparedCheck && <DatabaseCheckAlert check={preparedCheck} />}
          <div className="flex items-center justify-between gap-2">
            <Button type="link" className="px-0" onClick={() => setUsePrepared(false)}>
              {t('Use a different SQL Server')}
            </Button>
            <div className="flex gap-2">
              {preparedCheck && !preparedCheck.ok && (
                <Button onClick={() => setPreparedCheck(null)} loading={testing}>
                  {t('Try again')}
                </Button>
              )}
              <Button type="primary" disabled={!checkIsCurrent} onClick={() => setStep(1)}>
                {t('Next')}
              </Button>
            </div>
          </div>
        </Card>
      )}

      <div hidden={step !== 0 || usePrepared}>
        <Card>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650, color: palette.textStrong }}>{t('Connect to SQL Server')}</h1>
          <p style={{ margin: '6px 0 22px', color: palette.textMuted }}>
            {t('Botream keeps everything in one SQL Server database. It is created if it does not exist yet.')}
          </p>
          {/* Named forms: both have a password field, and ids must stay unique on the page. */}
          <Form form={connectionForm} name="connection" layout="vertical" requiredMark={false} initialValues={DEFAULT_CONNECTION}>
            <div className="flex gap-3">
              <Form.Item name="host" label={t('Server')} className="flex-1" rules={[{ required: true, message: t('Enter the SQL Server host') }]} extra={t('Host name or IP; for a named instance use its TCP port')}>
                <Input placeholder="localhost" autoFocus />
              </Form.Item>
              <Form.Item name="port" label={t('Port')} className="w-28" rules={[{ required: true }]}>
                <InputNumber min={1} max={65535} className="w-full" />
              </Form.Item>
            </div>
            <Form.Item name="database" label={t('Database')} rules={[{ required: true, message: t('Enter a database name') }, { pattern: /^[A-Za-z_][A-Za-z0-9_]*$/, message: t('Letters, digits and _ only') }]}>
              <Input placeholder="Botream" />
            </Form.Item>
            <div className="flex gap-3">
              <Form.Item name="username" label={t('SQL login')} className="flex-1" rules={[{ required: true, message: t('Enter the login') }]}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item name="password" label={t('Password')} className="flex-1" rules={[{ required: true, message: t('Enter the password') }]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </div>
            <Form.Item name="trustServerCertificate" valuePropName="checked" className="mb-4">
              <Checkbox>{t('Trust the server certificate (usual for SQL Server on the company network)')}</Checkbox>
            </Form.Item>
          </Form>

          {check && (checkIsCurrent || !check.ok) && <DatabaseCheckAlert check={check} />}

          <div className="flex justify-between gap-2">
            <Button onClick={() => void testConnection()} loading={testing}>
              {t('Test connection')}
            </Button>
            <Button type="primary" disabled={!checkIsCurrent} onClick={() => setStep(1)}>
              {t('Next')}
            </Button>
          </div>
        </Card>
      </div>

      <div hidden={step !== 1}>
        <Card>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 650, color: palette.textStrong }}>{t('Administrator')}</h1>
          <p style={{ margin: '6px 0 22px', color: palette.textMuted }}>{t('The first account, with full access. More users are added later under Administration → Users.')}</p>

          {existingUsers && (
            <div className="mb-5">
              <Checkbox checked={keepUsers} onChange={(event) => setKeepUsers(event.target.checked)}>
                {t('Keep the existing accounts (sign in with an existing administrator)')}
              </Checkbox>
              <div className="mt-3">
                <div style={{ fontSize: 13, color: palette.textMuted, marginBottom: 4 }}>{t('Encryption key of the previous installation (optional)')}</div>
                <Input.Password value={encryptionKey} onChange={(event) => setEncryptionKey(event.target.value)} placeholder={t('44 characters, ends with =')} />
                <div style={{ fontSize: 12, color: palette.textSubtle, marginTop: 4 }}>
                  {t('Without it, stored passwords (vaults, mail, AI key) cannot be read and must be entered again.')}
                </div>
              </div>
            </div>
          )}

          <Form form={adminForm} name="admin" layout="vertical" requiredMark={false} initialValues={{ username: 'admin' }} disabled={existingUsers && keepUsers}>
            <div className="flex gap-3">
              <Form.Item name="username" label={t('Username')} className="flex-1" rules={[{ required: true, min: 3, message: t('At least 3 characters') }, { pattern: /^[A-Za-z0-9._-]+$/, message: t('Letters, digits, . _ - only') }]}>
                <Input autoComplete="off" />
              </Form.Item>
              <Form.Item name="email" label={t('Email')} className="flex-1" rules={[{ required: true, type: 'email', message: t('Enter a valid email address') }]}>
                <Input autoComplete="off" />
              </Form.Item>
            </div>
            <div className="flex gap-3">
              <Form.Item name="password" label={t('Password')} className="flex-1" rules={[{ required: true, min: 8, message: t('At least 8 characters') }]}>
                <Input.Password autoComplete="new-password" />
              </Form.Item>
              <Form.Item
                name="confirm"
                label={t('Repeat password')}
                className="flex-1"
                dependencies={['password']}
                rules={[
                  { required: true, message: t('Repeat the password') },
                  ({ getFieldValue }) => ({
                    validator: (_, value: string) => (value === getFieldValue('password') ? Promise.resolve() : Promise.reject(new Error(t('The passwords differ')))),
                  }),
                ]}
              >
                <Input.Password autoComplete="new-password" />
              </Form.Item>
            </div>
          </Form>

          <div className="flex justify-between gap-2">
            <Button onClick={() => setStep(0)} disabled={finishing}>
              {t('Back')}
            </Button>
            <Button type="primary" onClick={() => void finish()} loading={finishing}>
              {finishing ? t('Setting up the database…') : t('Finish setup')}
            </Button>
          </div>
        </Card>
      </div>

      {step === 2 && result && (
        <Card>
          <Result status="success" title={t('Botream is ready')} subTitle={t('Note down the two keys below; they are not shown again.')} className="pb-2" />
          <div className="flex flex-col gap-4">
            <KeyField
              label={t('Agent registration token')}
              value={result.agentRegistrationToken}
              help={t('Enter it when installing an agent on a client machine (it is also under Administration → Agents).')}
            />
            <KeyField
              label={t('Encryption key')}
              value={result.encryptionKey}
              help={t('Keep a copy somewhere safe: a reinstall needs it to read stored passwords.')}
            />
            <div style={{ fontSize: 12, color: palette.textSubtle }}>{t('Settings saved to {path}', { path: result.configPath })}</div>
          </div>
          <Button
            type="primary"
            block
            size="large"
            className="mt-6"
            icon={opening ? <LoadingOutlined /> : undefined}
            disabled={opening}
            onClick={() => {
              setOpening(true);
              void openBotream();
            }}
          >
            {opening ? t('Starting Botream…') : t('Open Botream')}
          </Button>
        </Card>
      )}
    </Shell>
  );
}

/** What the connection test found: the database to create, fill or keep, or why it failed. */
function DatabaseCheckAlert({ check }: { check: DatabaseCheck }) {
  if (!check.ok) return <Alert type="error" showIcon className="mb-4" message={t('Cannot connect')} description={check.message} />;
  return (
    <Alert
      type={check.hasBotreamData ? 'warning' : 'success'}
      showIcon
      className="mb-4"
      message={t('Connected to SQL Server {version}', { version: check.serverVersion })}
      description={
        !check.databaseExists
          ? t('The database does not exist yet; setup creates it.')
          : check.hasBotreamData
            ? check.userCount === 1
              ? t('This database already holds Botream data (1 user). It is updated and kept.')
              : t('This database already holds Botream data ({count} users). It is updated and kept.', { count: check.userCount })
            : t('The database exists and is empty; setup creates the tables.')
      }
    />
  );
}

function KeyField({ label, value, help }: { label: string; value: string; help: string }) {
  return (
    <div>
      <div style={{ fontWeight: 600, color: palette.textStrong, marginBottom: 4 }}>{label}</div>
      <Typography.Paragraph copyable={{ text: value }} className="mb-1 rounded-lg px-3 py-2" style={{ background: '#f8f9fb', fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 13, wordBreak: 'break-all' }}>
        {value}
      </Typography.Paragraph>
      <div style={{ fontSize: 12, color: palette.textMuted }}>{help}</div>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-full flex-col items-center px-4 py-10" style={{ background: palette.pageBg }}>
      <div className="absolute right-4 top-4">
        <LanguageSelect />
      </div>
      <div className="w-full max-w-[560px]">
        <div className="mb-6 flex flex-col items-center gap-2">
          <BrandMark size={40} />
          <div style={{ color: palette.textMuted }}>{t('First-time setup')}</div>
        </div>
        {children}
      </div>
    </div>
  );
}
