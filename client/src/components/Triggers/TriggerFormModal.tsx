import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { App, Form, Input, InputNumber, Modal, Radio, Select, Switch, Tag } from 'antd';
import type { DefaultOptionType } from 'antd/es/select';
import { ApiOutlined, FolderOpenOutlined, MailOutlined, OrderedListOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { AGENT_TRIGGER_TYPES, parseHotkey, QUEUE_TRIGGER_MAX_RUNS, TRIGGER_INPUT, type TriggerDto, type TriggerType, type TriggerWithToken } from '@task1/shared';
import { useAgentGroups } from '@/hooks/useAdmin';
import { useAgents } from '@/hooks/useExecutions';
import { useQueues } from '@/hooks/useQueues';
import { useTaskInterface, useTaskList } from '@/hooks/useTasks';
import { useTriggerMutations } from '@/hooks/useTriggers';
import { useVaultCredentials, useVaults } from '@/hooks/useVaults';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

export const TRIGGER_TYPE_VIEW: Record<TriggerType, { label: string; icon: ReactNode; description: string }> = {
  file: { label: t('File'), icon: <FolderOpenOutlined />, description: t('A file appears in a folder on the agent machine') },
  mail: { label: t('Mail'), icon: <MailOutlined />, description: t('A mail arrives in a mailbox (checked by the agent)') },
  webhook: { label: t('Webhook'), icon: <ApiOutlined />, description: t('Another system calls the trigger’s web address') },
  hotkey: { label: t('Hotkey'), icon: <ThunderboltOutlined />, description: t('Someone presses a key combination on the agent machine') },
  queue: { label: t('Work queue'), icon: <OrderedListOutlined />, description: t('A work queue has new items to process') },
};

/** A translated sentence with its `{input}` placeholder shown as code. */
function withCode(sentence: string, code: string): ReactNode {
  const [before, after = ''] = sentence.split('{input}');
  return (
    <>
      {before}
      <code>{code}</code>
      {after}
    </>
  );
}

/** Webhook target select values: 'any', 'agent:<id>' or 'group:<id>'. */
const ANY_AGENT = 'any';

function targetOf(value: string): { agentId: number | null; agentGroupId: number | null } {
  const [kind, id] = value.split(':');
  if (kind === 'agent') return { agentId: Number(id), agentGroupId: null };
  if (kind === 'group') return { agentId: null, agentGroupId: Number(id) };
  return { agentId: null, agentGroupId: null };
}

/** parseHotkey's English reason, translated (two of them carry the key the user typed). */
function hotkeyError(error: string): string {
  const modifier = /^Unknown modifier '(.*)'/.exec(error);
  if (modifier) return t("Unknown modifier '{modifier}': use Ctrl, Alt, Shift or Win", { modifier: modifier[1]! });
  const key = /^Unknown key '(.*)'/.exec(error);
  if (key) return t("Unknown key '{key}': use a letter, a digit, F1–F24 or a named key such as Space or PageDown", { key: key[1]! });
  return t(error);
}

/** Records the key combination the user presses (Ctrl+Shift+F9). */
function HotkeyInput({ value, onChange }: { value?: string; onChange?: (value: string) => void }) {
  const record = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Tab') return;
    event.preventDefault();
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key)) return;
    // The physical key (event.code): Shift+1 is "1", not "!", and any keyboard layout gives the same letters.
    const named: Record<string, string> = { ' ': 'Space', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' };
    const physical = /^Key([A-Z])$|^Digit(\d)$/.exec(event.code);
    const numpad = /^Numpad(\d)$/.exec(event.code);
    const key = physical ? (physical[1] ?? physical[2])! : numpad ? `Numpad${numpad[1]}` : (named[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key));
    const parts = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', key].filter(Boolean);
    onChange?.(parts.join('+'));
  };
  return <Input value={value} onKeyDown={record} onChange={(event) => onChange?.(event.target.value)} placeholder={t('Press the keys, e.g. {example}', { example: 'Ctrl+Shift+F9' })} style={{ maxWidth: 260 }} />;
}

interface TriggerFormModalProps {
  open: boolean;
  /** Null creates a new trigger. */
  trigger: TriggerDto | null;
  onClose: () => void;
  /** A new webhook's token, shown once. */
  onToken: (created: TriggerWithToken) => void;
}

export function TriggerFormModal({ open, trigger, onClose, onToken }: TriggerFormModalProps) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const [type, setType] = useState<TriggerType>('file');
  const { data: tasks = [] } = useTaskList({ workspace: 'public' });
  const { data: agents = [] } = useAgents(open);
  const { data: groups = [] } = useAgentGroups(open);
  const { data: vaults = [] } = useVaults(open && type === 'mail');
  const { data: queues = [] } = useQueues(open && type === 'queue');
  const taskId = Form.useWatch('taskId', form) as number | undefined;
  const vaultName = Form.useWatch(['config', 'vault'], form) as string | undefined;
  const authType = Form.useWatch(['config', 'authType'], form) as string | undefined;
  const { data: credentials = [] } = useVaultCredentials(vaults.find((vault) => vault.name === vaultName)?.id);
  const { data: taskInterface } = useTaskInterface(taskId);
  const { create, update } = useTriggerMutations();
  const watched = AGENT_TRIGGER_TYPES.includes(type);
  const declaresTrigger = taskInterface?.inputs.some((input) => input.name === TRIGGER_INPUT) ?? true;

  useEffect(() => {
    if (!open) return;
    const initialType = trigger?.type ?? 'file';
    setType(initialType);
    form.resetFields();
    form.setFieldsValue({
      name: trigger?.name ?? '',
      taskId: trigger?.taskId,
      agent: trigger?.agentId ? `agent:${trigger.agentId}` : trigger?.agentGroupId ? `group:${trigger.agentGroupId}` : AGENT_TRIGGER_TYPES.includes(initialType) ? undefined : ANY_AGENT,
      isActive: trigger?.isActive ?? true,
      config: { filter: '*.*', event: 'created', port: 993, security: 'ssl', authType: 'password', folder: initialType === 'mail' ? 'INBOX' : undefined, intervalSeconds: 60, maxRuns: 1, ...(trigger?.config ?? {}) },
      ...Object.fromEntries(Object.entries(trigger?.inputs ?? {}).map(([name, value]) => [`input:${name}`, typeof value === 'string' ? value : JSON.stringify(value)])),
    });
  }, [open, trigger, form]);

  const submit = async () => {
    const values = (await form.validateFields()) as Record<string, unknown> & { name: string; taskId: number; agent: string; isActive: boolean; config?: Record<string, unknown> };
    const inputs = Object.fromEntries(
      (taskInterface?.inputs ?? [])
        .filter((input) => input.name !== TRIGGER_INPUT)
        .map((input) => [input.name, values[`input:${input.name}`]] as const)
        .filter(([, value]) => value !== undefined && value !== ''),
    );
    const config = Object.fromEntries(Object.entries(values.config ?? {}).filter(([, value]) => value !== undefined && value !== ''));
    const target = targetOf(values.agent);
    const request = { name: values.name.trim(), taskId: values.taskId, ...target, config, inputs, isActive: values.isActive };
    try {
      if (trigger) {
        await update.mutateAsync({ id: trigger.id, request });
        message.success(t('Trigger saved'));
      } else {
        const created = await create.mutateAsync({ ...request, type });
        message.success(t('Trigger {name} created', { name: request.name }));
        if (created.webhookToken) onToken(created);
      }
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the trigger')));
    }
  };

  const agentOptions: DefaultOptionType[] = agents.map((agent) => ({
    value: `agent:${agent.id}`,
    // Triggers run on unattended robot agents (Runner license seats).
    disabled: agent.mode === 'workstation',
    label:
      agent.mode === 'workstation'
        ? t('{name} (workstation: triggers need a robot agent)', { name: agent.name })
        : agent.approvalStatus !== 'Approved'
        ? t('{name} (not approved)', { name: agent.name })
        : agent.status === 'Offline'
          ? t('{name} (offline)', { name: agent.name })
          : agent.name,
  }));

  return (
    <Modal
      title={trigger ? t('Edit trigger') : t('New trigger')}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={trigger ? t('Save') : t('Create')}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      width={680}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        <Form.Item label={t('Starts when')} required>
          <Radio.Group
            value={type}
            onChange={(event) => {
              const next = event.target.value as TriggerType;
              setType(next);
              // Watched triggers run on one agent: "any" does not apply to them.
              const agent = form.getFieldValue('agent') as string | undefined;
              if (AGENT_TRIGGER_TYPES.includes(next) && !agent?.startsWith('agent:')) form.setFieldValue('agent', undefined);
              if (!AGENT_TRIGGER_TYPES.includes(next) && agent === undefined) form.setFieldValue('agent', ANY_AGENT);
              // The file folder and the mail folder share a field: a path is no IMAP folder and the other way round.
              form.setFieldValue(['config', 'folder'], next === 'mail' ? 'INBOX' : undefined);
            }}
            disabled={trigger !== null}
            className="grid w-full grid-cols-2 gap-2"
          >
            {(Object.keys(TRIGGER_TYPE_VIEW) as TriggerType[]).map((key) => (
              <Radio.Button key={key} value={key} style={{ height: 'auto', padding: '8px 12px', borderRadius: 8, lineHeight: 1.35 }}>
                <div style={{ fontWeight: 600 }}>
                  {TRIGGER_TYPE_VIEW[key].icon} {TRIGGER_TYPE_VIEW[key].label}
                </div>
                <div style={{ fontSize: 12, color: palette.textMuted, whiteSpace: 'normal' }}>{TRIGGER_TYPE_VIEW[key].description}</div>
              </Radio.Button>
            ))}
          </Radio.Group>
        </Form.Item>
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, whitespace: true, message: t('Enter a name') }, { max: 100 }]}>
          <Input placeholder={t('e.g. New invoices')} />
        </Form.Item>
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item name="taskId" label={t('Task')} rules={[{ required: true, message: t('Choose a task') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder={t('Task to run')}
              options={tasks.map((task) => ({ value: task.id, label: task.name, disabled: task.versionNumber === null, title: task.versionNumber === null ? t('Push the task first: triggers run its public version') : undefined }))}
            />
          </Form.Item>
          <Form.Item
            name="agent"
            label={watched ? t('Agent (watches and runs)') : t('Runs on')}
            rules={watched ? [{ validator: (_, value: string) => (value?.startsWith('agent:') ? Promise.resolve() : Promise.reject(new Error(t('Choose the agent')))) }] : []}
          >
            <Select
              showSearch
              optionFilterProp="label"
              options={
                watched
                  ? agentOptions
                  : [
                      { value: ANY_AGENT, label: t('Any available agent') },
                      ...(groups.length > 0 ? [{ label: t('Agent groups'), options: groups.map((group) => ({ value: `group:${group.id}`, label: t('{name} ({count} agents)', { name: group.name, count: group.agents.length }) })) }] : []),
                      { label: t('Agents'), options: agentOptions },
                    ]
              }
            />
          </Form.Item>
        </div>

        {type === 'file' && (
          <>
            <Form.Item name={['config', 'folder']} label={t('Folder')} rules={[{ required: true, message: t('Enter the folder to watch') }]} extra={t('On the agent machine, or a share it can reach ({example}). {variable} and other variables work.', { example: '\\\\server\\share\\in', variable: '%USERPROFILE%' })}>
              <Input placeholder="C:\Invoices\In" />
            </Form.Item>
            <div className="grid grid-cols-3 gap-x-4">
              <Form.Item name={['config', 'filter']} label={t('Files')}>
                <Input placeholder="*.pdf" />
              </Form.Item>
              <Form.Item name={['config', 'event']} label={t('When a file is')}>
                <Select options={[{ value: 'created', label: t('Created') }, { value: 'changed', label: t('Changed') }, { value: 'deleted', label: t('Deleted') }]} />
              </Form.Item>
              <Form.Item name={['config', 'subfolders']} label={t('Subfolders too')} valuePropName="checked">
                <Switch />
              </Form.Item>
            </div>
          </>
        )}

        {type === 'mail' && (
          <>
            <div className="grid grid-cols-[1fr_110px_150px] gap-x-4">
              <Form.Item name={['config', 'server']} label={t('IMAP server')} rules={[{ required: true, message: t('Enter the IMAP server') }]}>
                <Input placeholder="outlook.office365.com" />
              </Form.Item>
              <Form.Item name={['config', 'port']} label={t('Port')}>
                <InputNumber min={1} max={65535} className="w-full" />
              </Form.Item>
              <Form.Item name={['config', 'security']} label={t('Security')}>
                <Select options={[{ value: 'ssl', label: 'SSL/TLS' }, { value: 'starttls', label: 'STARTTLS' }, { value: 'none', label: t('None') }]} />
              </Form.Item>
            </div>
            <Form.Item name={['config', 'authType']} label={t('Sign-in')}>
              <Radio.Group
                options={[
                  { value: 'password', label: t('User name and password') },
                  { value: 'oauth2', label: t('Microsoft 365 (OAuth, app registration)') },
                ]}
              />
            </Form.Item>
            {authType === 'oauth2' && (
              <div className="grid grid-cols-2 gap-x-4">
                <Form.Item name={['config', 'tenant']} label={t('Tenant')} rules={[{ required: true, message: t('Enter the tenant') }]}>
                  <Input placeholder="contoso.onmicrosoft.com" />
                </Form.Item>
                <Form.Item name={['config', 'mailbox']} label={t('Mailbox')} rules={[{ required: true, message: t('Enter the mailbox address') }]}>
                  <Input placeholder="orders@contoso.com" />
                </Form.Item>
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-4">
              <Form.Item name={['config', 'vault']} label={t('Vault')} rules={[{ required: true, message: t('Choose the vault') }]}>
                <Select showSearch options={vaults.map((vault) => ({ value: vault.name, label: vault.name }))} onChange={() => form.setFieldValue(['config', 'credential'], undefined)} />
              </Form.Item>
              <Form.Item
                name={['config', 'credential']}
                label={t('Credential')}
                rules={[{ required: true, message: t('Choose the credential') }]}
                extra={authType === 'oauth2' ? t('User name: the application (client) id; password: the client secret.') : undefined}
              >
                <Select showSearch options={credentials.map((credential) => ({ value: credential.name, label: credential.name }))} />
              </Form.Item>
            </div>
            <div className="grid grid-cols-2 gap-x-4">
              <Form.Item name={['config', 'fromContains']} label={t('From contains')}>
                <Input placeholder="@supplier.com" />
              </Form.Item>
              <Form.Item name={['config', 'subjectContains']} label={t('Subject contains')}>
                <Input placeholder={t('Invoice')} />
              </Form.Item>
              <Form.Item name={['config', 'folder']} label={t('Mail folder')}>
                <Input placeholder="INBOX" />
              </Form.Item>
              <Form.Item name={['config', 'intervalSeconds']} label={t('Check every (seconds)')}>
                <InputNumber min={15} max={3600} className="w-full" />
              </Form.Item>
            </div>
            <div style={{ color: palette.textMuted, fontSize: 12, marginTop: -8, marginBottom: 12 }}>
              {t('Unread mails that match start the task one by one and are marked as read.')}
            </div>
          </>
        )}

        {type === 'hotkey' && (
          <Form.Item
            name={['config', 'keys']}
            label={t('Key combination')}
            rules={[
              { required: true, message: t('Press a key combination') },
              {
                validator: (_, value: string | undefined) => {
                  if (!value) return Promise.resolve();
                  const parsed = parseHotkey(value);
                  return 'error' in parsed ? Promise.reject(new Error(hotkeyError(parsed.error))) : Promise.resolve();
                },
              },
            ]}
            extra={t('Works while someone is signed in on the agent machine and the Botream Agent tray app runs.')}
          >
            <HotkeyInput />
          </Form.Item>
        )}

        {type === 'queue' && (
          <>
            <div className="grid grid-cols-[1fr_200px] gap-x-4">
              <Form.Item name={['config', 'queue']} label={t('Queue')} rules={[{ required: true, message: t('Choose the queue') }]}>
                <Select
                  showSearch
                  placeholder={t('Queue to watch')}
                  options={queues.map((queue) => ({ value: queue.name, label: t('{name} ({count} new)', { name: queue.name, count: queue.counts.New }) }))}
                />
              </Form.Item>
              <Form.Item name={['config', 'maxRuns']} label={t('Runs at once')} extra={t('Up to {count}', { count: QUEUE_TRIGGER_MAX_RUNS })}>
                <InputNumber min={1} max={QUEUE_TRIGGER_MAX_RUNS} className="w-full" />
              </Form.Item>
            </div>
            <div style={{ color: palette.textMuted, fontSize: 13, marginTop: -8, marginBottom: 16 }}>
              {t('While the queue has new items, the task starts (on more agents when Runs at once is higher), so it should take them with')} <code>loop --type:queue</code>.{' '}
              {t('A run that takes no item is not started again until new items arrive.')}
            </div>
          </>
        )}

        {type === 'webhook' && (          <div style={{ color: palette.textMuted, fontSize: 13, marginBottom: 16 }}>
            {t('The trigger gets a web address and a token when it is created.')} {t('Other systems call it with')} <code>POST</code>;{' '}
            {t('the request body reaches the task as')} <code>$trigger.Body$</code>.
          </div>
        )}

        {taskInterface && !declaresTrigger && (
          <div className="mb-4 rounded-lg px-3 py-2" style={{ background: '#fffbeb', border: '1px solid #fde68a', fontSize: 13, color: '#92400e' }}>
            {withCode(t('The task has no {input} input, so it will not see the event’s details.'), 'trigger')} {t('Add this line to use them:')}{' '}
            <code>input --name:trigger --type:record --required:false</code>
          </div>
        )}

        {taskInterface && taskInterface.inputs.some((input) => input.name !== TRIGGER_INPUT) && (
          <>
            <div className="mb-2" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
              {t('Inputs').toLocaleUpperCase(getLocale())}
            </div>
            <div className="grid grid-cols-2 gap-x-4">
              {taskInterface.inputs
                .filter((input) => input.name !== TRIGGER_INPUT)
                .map((input) => (
                  <Form.Item
                    key={input.name}
                    name={`input:${input.name}`}
                    label={
                      <span className="flex items-center gap-2">
                        {input.name}
                        <Tag bordered={false} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                          {input.type}
                        </Tag>
                      </span>
                    }
                    rules={input.isRequired && input.defaultValue === null ? [{ required: true, message: t('{name} is required', { name: input.name }) }] : []}
                  >
                    <Input placeholder={input.defaultValue ?? undefined} />
                  </Form.Item>
                ))}
            </div>
          </>
        )}

        <Form.Item name="isActive" label={t('Active')} valuePropName="checked" className="mb-0">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
