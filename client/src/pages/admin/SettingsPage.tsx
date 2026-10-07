import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Modal,
  Skeleton,
  Switch,
  Tag,
} from 'antd';
import {
  DeleteOutlined,
  LoginOutlined,
  MailOutlined,
  RightOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import {
  SETTING_CATEGORIES,
  SETTING_DEFINITIONS,
  SETTING_KEYS,
  settingValueSchema,
  type DirectoryTestResult,
  type SettingCategory,
  type SettingDefinition,
  type SettingDto,
  type SettingKey,
} from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useSettings, useSettingsMutations } from '@/hooks/useAdmin';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

type Value = boolean | number | string;

const CATEGORY_DESCRIPTIONS: Record<SettingCategory, string> = {
  'Directory (LDAP)':
    'Sign-in with Active Directory or LDAP accounts, and which groups get which role.',
  Agents: 'Which machines may run tasks.',
  Executions: 'How much execution history is kept.',
  'Self-healing': 'What robots do when an element is not found by its selector.',
  Notifications: 'Who hears about problems.',
  'Mail (SMTP)': 'The mail server used for notification emails.',
  AI: 'The language model behind the AI Task Generator and the failure analysis.',
  Audit: 'How long security-relevant actions are kept.',
};

function definition(key: SettingKey): SettingDefinition {
  return SETTING_DEFINITIONS[key];
}

/** Secret fields: typing replaces the stored value, "Clear" removes it, empty keeps it. */
function SecretInput({
  setting,
  value,
  onChange,
}: {
  setting: SettingDto;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const clearing = value === '';
  return (
    <div className="flex items-center gap-2">
      <Input.Password
        value={clearing ? '' : (value ?? '')}
        onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
        placeholder={
          clearing
            ? 'Will be removed on save'
            : setting.hasValue
              ? '•••••••• (stored, type to replace)'
              : 'Not set'
        }
        autoComplete="new-password"
        style={{ maxWidth: 360 }}
        disabled={clearing}
      />
      {setting.hasValue &&
        (clearing ? (
          <Button icon={<UndoOutlined />} onClick={() => onChange(undefined)}>
            Keep
          </Button>
        ) : (
          <Button icon={<DeleteOutlined />} onClick={() => onChange('')}>
            Clear
          </Button>
        ))}
    </div>
  );
}

function SettingField({
  setting,
  value,
  onChange,
}: {
  setting: SettingDto;
  value: Value | undefined;
  onChange: (value: Value | undefined) => void;
}) {
  const def = definition(setting.key as SettingKey);
  switch (def.type) {
    case 'boolean':
      return <Switch checked={Boolean(value)} onChange={onChange} />;
    case 'number':
      return (
        <InputNumber
          value={typeof value === 'number' ? value : null}
          min={def.min}
          max={def.max}
          precision={0}
          onChange={(next) => onChange(next ?? def.min)}
          addonAfter={'unit' in def ? def.unit : undefined}
          style={{ width: 200 }}
        />
      );
    case 'secret':
      return (
        <SecretInput setting={setting} value={value as string | undefined} onChange={onChange} />
      );
    case 'string':
      return (
        <Input
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          placeholder={'placeholder' in def ? def.placeholder : undefined}
          maxLength={def.maxLength}
          style={{ maxWidth: 480 }}
        />
      );
  }
}

export default function SettingsPage() {
  const { message, modal } = App.useApp();
  const { data: settings, isPending } = useSettings();
  const { save, testEmail, testDirectory, runRetention } = useSettingsMutations();
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [directoryResult, setDirectoryResult] = useState<DirectoryTestResult | null>(null);
  const [directoryForm] = Form.useForm<{ username: string; password: string }>();
  /** Current form values; secrets start empty (unchanged). */
  const [values, setValues] = useState<Partial<Record<SettingKey, Value>>>({});
  const [testOpen, setTestOpen] = useState(false);
  const [testForm] = Form.useForm<{ to: string }>();
  /** The sections shown open; all start closed. */
  const [open, setOpen] = useState<ReadonlySet<SettingCategory>>(new Set());
  const toggle = (category: SettingCategory) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(category)) next.add(category);
      return next;
    });

  const stored = useMemo(
    () => new Map((settings ?? []).map((setting) => [setting.key as SettingKey, setting])),
    [settings],
  );
  useEffect(() => {
    if (!settings) return;
    setValues(
      Object.fromEntries(
        settings
          .filter((setting) => setting.value !== null)
          .map((setting) => [setting.key, setting.value]),
      ),
    );
  }, [settings]);

  const changes = useMemo(() => {
    const changed: Partial<Record<SettingKey, Value>> = {};
    for (const key of SETTING_KEYS) {
      const value = values[key];
      if (definition(key).type === 'secret') {
        if (value !== undefined) changed[key] = value;
      } else if (value !== undefined && value !== stored.get(key)?.value) {
        changed[key] = value;
      }
    }
    return changed;
  }, [values, stored]);
  const errors = useMemo(() => {
    const found: Partial<Record<SettingKey, string>> = {};
    for (const [key, value] of Object.entries(changes) as [SettingKey, Value][]) {
      const result = settingValueSchema(definition(key)).safeParse(value);
      if (!result.success) found[key] = result.error.issues[0]?.message ?? 'Invalid value';
    }
    const audit = changes['audit.retentionDays'];
    if (typeof audit === 'number' && audit > 0 && audit < 30)
      found['audit.retentionDays'] = 'At least 30 days, or 0 to keep forever';
    return found;
  }, [changes]);
  const dirty = Object.keys(changes).length > 0;
  const valid = Object.keys(errors).length === 0;

  const submit = async () => {
    try {
      await save.mutateAsync(changes as Record<string, Value>);
      message.success('Settings saved');
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not save the settings'));
    }
  };

  const sendTest = async ({ to }: { to: string }) => {
    try {
      await testEmail.mutateAsync(to);
      message.success(`Test email sent to ${to}`);
      setTestOpen(false);
    } catch (error) {
      message.error(getErrorMessage(error, 'The test email could not be sent'));
    }
  };

  const tryDirectory = async ({ username, password }: { username: string; password: string }) => {
    try {
      setDirectoryResult(await testDirectory.mutateAsync({ username, password }));
    } catch (error) {
      message.error(getErrorMessage(error, 'The test failed'));
    }
  };

  const cleanup = () =>
    modal.confirm({
      title: 'Delete old records now?',
      content:
        'Executions, their logs and audit entries older than the saved retention periods are deleted. This cannot be undone.',
      okText: 'Delete old records',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const result = await runRetention.mutateAsync();
          message.success(
            `Deleted ${result.executionsDeleted} executions, ${result.logsDeleted} log lines and ${result.auditEntriesDeleted} audit entries`,
          );
        } catch (error) {
          message.error(getErrorMessage(error, 'The cleanup failed'));
        }
      },
    });

  const categoryActions: Partial<Record<SettingCategory, ReactNode>> = {
    'Directory (LDAP)': (
      <Button
        size="small"
        icon={<LoginOutlined />}
        onClick={() => {
          setDirectoryResult(null);
          setDirectoryOpen(true);
        }}
        disabled={dirty}
      >
        Test sign-in
      </Button>
    ),
    'Mail (SMTP)': (
      <Button
        size="small"
        icon={<MailOutlined />}
        onClick={() => setTestOpen(true)}
        disabled={dirty}
      >
        Send test email
      </Button>
    ),
    Executions: (
      <Button size="small" onClick={cleanup} disabled={dirty}>
        Clean up now
      </Button>
    ),
  };

  return (
    <div className="pb-8">
      <PageHeader
        title="Settings"
        description="Platform-wide configuration. Changes apply immediately after saving."
        actions={
          <div className="flex items-center gap-2">
            {dirty && (
              <Button
                icon={<UndoOutlined />}
                onClick={() =>
                  setValues(
                    Object.fromEntries(
                      (settings ?? []).filter((s) => s.value !== null).map((s) => [s.key, s.value]),
                    ),
                  )
                }
              >
                Discard
              </Button>
            )}
            <Button
              type="primary"
              icon={<SaveOutlined />}
              disabled={!dirty || !valid}
              loading={save.isPending}
              onClick={() => void submit()}
            >
              Save changes
            </Button>
          </div>
        }
      />
      {isPending || !settings ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {SETTING_CATEGORIES.map((category) => {
            const keys = SETTING_KEYS.filter((key) => definition(key).category === category);
            const isOpen = open.has(category);
            const unsaved = keys.filter((key) => key in changes).length;
            const invalid = keys.some((key) => errors[key]);
            return (
              <Card
                key={category}
                title={
                  <div
                    className="flex cursor-pointer select-none items-center gap-3 py-1"
                    role="button"
                    aria-expanded={isOpen}
                    tabIndex={0}
                    onClick={() => toggle(category)}
                    onKeyDown={(event) =>
                      (event.key === 'Enter' || event.key === ' ') &&
                      (event.preventDefault(), toggle(category))
                    }
                  >
                    <RightOutlined
                      style={{
                        fontSize: 12,
                        color: palette.textMuted,
                        transition: 'transform .2s',
                        transform: isOpen ? 'rotate(90deg)' : undefined,
                      }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {category}
                        {unsaved > 0 && (
                          <Tag color={invalid ? 'error' : 'processing'}>{unsaved} unsaved</Tag>
                        )}
                      </div>
                      <div
                        style={{
                          fontWeight: 400,
                          fontSize: 13,
                          color: palette.textMuted,
                          whiteSpace: 'normal',
                        }}
                      >
                        {CATEGORY_DESCRIPTIONS[category]}
                      </div>
                    </div>
                  </div>
                }
                extra={isOpen ? categoryActions[category] : undefined}
                styles={{
                  header: isOpen ? undefined : { borderBottom: 'none' },
                  body: isOpen ? { paddingTop: 4, paddingBottom: 4 } : { display: 'none' },
                }}
              >
                {isOpen && (
                  <Form layout="vertical" component="div">
                    {keys.map((key, index) => {
                      const def = definition(key);
                      const setting = stored.get(key)!;
                      return (
                        <div
                          key={key}
                          className="grid grid-cols-1 gap-x-8 gap-y-2 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]"
                          style={{
                            borderTop: index === 0 ? undefined : `1px solid ${palette.border}`,
                          }}
                        >
                          <div>
                            <div
                              className="flex items-center gap-2"
                              style={{ fontWeight: 550, color: palette.textStrong }}
                            >
                              {def.label}
                              {key in changes && <Tag color="processing">Unsaved</Tag>}
                            </div>
                            <div style={{ color: palette.textMuted, fontSize: 13, marginTop: 2 }}>
                              {def.description}
                            </div>
                            {setting.updatedBy && (
                              <div
                                style={{ color: palette.textSubtle, fontSize: 12, marginTop: 4 }}
                              >
                                Changed{' '}
                                {setting.updatedAt ? formatRelativeTime(setting.updatedAt) : ''} by{' '}
                                {setting.updatedBy}
                              </div>
                            )}
                          </div>
                          <Form.Item
                            className="mb-0 self-center"
                            validateStatus={errors[key] ? 'error' : undefined}
                            help={errors[key]}
                          >
                            <SettingField
                              setting={setting}
                              value={values[key]}
                              onChange={(value) =>
                                setValues((current) => {
                                  const next = { ...current };
                                  if (value === undefined) delete next[key];
                                  else next[key] = value;
                                  return next;
                                })
                              }
                            />
                          </Form.Item>
                        </div>
                      );
                    })}
                  </Form>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal
        title="Test directory sign-in"
        open={directoryOpen}
        onCancel={() => setDirectoryOpen(false)}
        okText="Test"
        okButtonProps={{ loading: testDirectory.isPending, icon: <LoginOutlined /> }}
        onOk={() => directoryForm.submit()}
        destroyOnHidden
        width={560}
      >
        <p style={{ color: palette.textMuted }}>
          Signs in to the directory with the saved settings and shows what Robira would do. No
          account is created, the password is not kept.
        </p>
        <Form
          form={directoryForm}
          layout="vertical"
          onFinish={(form) => void tryDirectory(form)}
          preserve={false}
        >
          <div className="flex gap-3">
            <Form.Item
              name="username"
              label="User name"
              className="flex-1"
              rules={[{ required: true, message: 'Enter a user name' }]}
            >
              <Input placeholder="ali or COMPANY\ali" autoFocus autoComplete="off" />
            </Form.Item>
            <Form.Item
              name="password"
              label="Password"
              className="flex-1"
              rules={[{ required: true, message: 'Enter the password' }]}
            >
              <Input.Password autoComplete="new-password" />
            </Form.Item>
          </div>
        </Form>
        {directoryResult && (
          <div className="flex flex-col gap-3">
            <Alert
              type={directoryResult.ok ? 'success' : directoryResult.user ? 'warning' : 'error'}
              showIcon
              message={directoryResult.message}
            />
            {directoryResult.user && (
              <Descriptions size="small" column={1} bordered>
                <Descriptions.Item label="Account">{directoryResult.user.dn}</Descriptions.Item>
                <Descriptions.Item label="Name">
                  {[directoryResult.user.firstName, directoryResult.user.lastName]
                    .filter(Boolean)
                    .join(' ') || '–'}
                </Descriptions.Item>
                <Descriptions.Item label="Email">
                  {directoryResult.user.email ?? '–'}
                </Descriptions.Item>
                <Descriptions.Item label="Role">
                  {directoryResult.user.role ?? 'None (cannot sign in)'}
                </Descriptions.Item>
                <Descriptions.Item label="Groups">
                  {directoryResult.user.groups.length === 0 ? (
                    '–'
                  ) : (
                    <div className="flex max-h-40 flex-col overflow-auto" style={{ fontSize: 12 }}>
                      {directoryResult.user.groups.map((group) => (
                        <span key={group}>{group}</span>
                      ))}
                    </div>
                  )}
                </Descriptions.Item>
              </Descriptions>
            )}
          </div>
        )}
      </Modal>

      <Modal
        title="Send a test email"
        open={testOpen}
        onCancel={() => setTestOpen(false)}
        okText="Send"
        okButtonProps={{ loading: testEmail.isPending, icon: <MailOutlined /> }}
        onOk={() => testForm.submit()}
        destroyOnHidden
      >
        <p style={{ color: palette.textMuted }}>
          Uses the saved mail settings. Save your changes first.
        </p>
        <Form
          form={testForm}
          layout="vertical"
          onFinish={(form) => void sendTest(form)}
          preserve={false}
        >
          <Form.Item
            name="to"
            label="Recipient"
            rules={[{ required: true, type: 'email', message: 'Enter a valid email address' }]}
          >
            <Input placeholder="you@company.com" autoFocus />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
