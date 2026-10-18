import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, App, Button, Card, Dropdown, Empty, Modal, Switch, Table, Tag, Tooltip, Typography, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, KeyOutlined, MoreOutlined, NotificationOutlined, PlusOutlined } from '@ant-design/icons';
import type { TriggerDto, TriggerWithToken } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { RunsBlockedAlert } from '@/components/License/RunsBlockedAlert';
import { TRIGGER_TYPE_VIEW, TriggerFormModal } from '@/components/Triggers/TriggerFormModal';
import { useTriggerMutations, useTriggers } from '@/hooks/useTriggers';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

const LAST_STATUS: Record<NonNullable<TriggerDto['lastStatus']>, { color: string; label: string }> = {
  Started: { color: 'success', label: t('Started') },
  Queued: { color: 'processing', label: t('Waiting for an agent') },
  Failed: { color: 'error', label: t('Problem') },
};

/** What the trigger listens to, in one line. */
function describe(trigger: TriggerDto): string {
  const config = trigger.config as Record<string, string | number | boolean | undefined>;
  switch (trigger.type) {
    case 'file': {
      const values = { filter: String(config.filter ?? '*.*'), folder: String(config.folder ?? '') };
      const text =
        config.event === 'changed'
          ? t('{filter} changed in {folder}', values)
          : config.event === 'deleted'
            ? t('{filter} deleted in {folder}', values)
            : t('{filter} created in {folder}', values);
      return `${text}${config.subfolders ? ` ${t('(and subfolders)')}` : ''}`;
    }
    case 'mail':
      return [
        t('{folder} on {server}', { folder: String(config.folder ?? 'INBOX'), server: String(config.server ?? '') }),
        config.fromContains && t('from *{text}*', { text: String(config.fromContains) }),
        config.subjectContains && t('subject *{text}*', { text: String(config.subjectContains) }),
      ]
        .filter(Boolean)
        .join(', ');
    case 'hotkey':
      return String(config.keys ?? '');
    case 'webhook':
      return `POST ${trigger.webhookPath ?? ''}`;
    case 'queue':
      return Number(config.maxRuns ?? 1) > 1
        ? t('New items in {queue}, up to {count} runs at once', { queue: String(config.queue ?? ''), count: Number(config.maxRuns) })
        : t('New items in {queue}', { queue: String(config.queue ?? '') });
  }
}

export default function TriggersPage() {
  const { message, modal } = App.useApp();
  const { data: triggers, isPending } = useTriggers();
  const { update, remove, renewToken } = useTriggerMutations();
  const [form, setForm] = useState<{ open: boolean; trigger: TriggerDto | null }>({ open: false, trigger: null });
  const [token, setToken] = useState<TriggerWithToken | null>(null);

  const toggle = async (trigger: TriggerDto, isActive: boolean) => {
    try {
      await update.mutateAsync({ id: trigger.id, request: { isActive } });
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmDelete = (trigger: TriggerDto) =>
    modal.confirm({
      title: t('Delete {name}?', { name: trigger.name }),
      content: t('The task stays; only this trigger is removed. Past runs keep their history.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(trigger.id);
          message.success(t('{name} deleted', { name: trigger.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const confirmRenew = (trigger: TriggerDto) =>
    modal.confirm({
      title: t('Create a new token?'),
      content: t('The current token stops working at once: the systems that call this webhook need the new one.'),
      okText: t('New token'),
      onOk: async () => {
        try {
          setToken(await renewToken.mutateAsync(trigger.id));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<TriggerDto>['columns'] = [
    {
      title: t('Trigger'),
      key: 'name',
      render: (_, trigger) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{trigger.name}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Runs {task}', { task: trigger.taskName })}</div>
        </div>
      ),
    },
    {
      title: t('When'),
      key: 'when',
      render: (_, trigger) => (
        <div className="flex min-w-0 items-start gap-2">
          <Tag bordered={false} icon={TRIGGER_TYPE_VIEW[trigger.type].icon} style={{ marginInlineEnd: 0 }}>
            {TRIGGER_TYPE_VIEW[trigger.type].label}
          </Tag>
          <span className="truncate" style={{ color: palette.text, fontSize: 13, maxWidth: 320 }} title={describe(trigger)}>
            {describe(trigger)}
          </span>
        </div>
      ),
    },
    {
      title: t('Agent'),
      key: 'agent',
      render: (_, trigger) => trigger.agentName ?? (trigger.agentGroupName ? t('{name} (group)', { name: trigger.agentGroupName }) : <span style={{ color: palette.textMuted }}>{t('Any available')}</span>),
    },
    {
      title: t('Last event'),
      key: 'last',
      render: (_, trigger) =>
        trigger.lastStatus ? (
          <Tooltip title={trigger.lastMessage}>
            <span className="inline-flex flex-wrap items-center gap-2">
              <Tag color={LAST_STATUS[trigger.lastStatus].color} bordered={false} style={{ marginInlineEnd: 0 }}>
                {LAST_STATUS[trigger.lastStatus].label}
                {trigger.queued > 0 && ` (${trigger.queued})`}
              </Tag>
              {trigger.lastFiredAt && <span style={{ color: palette.textMuted, fontSize: 12 }}>{formatRelativeTime(trigger.lastFiredAt)}</span>}
              {trigger.lastExecutionId && trigger.lastStatus === 'Started' && (
                <Link to={`/executions/${trigger.lastExecutionId}`} style={{ fontSize: 12 }}>
                  #{trigger.lastExecutionId}
                </Link>
              )}
            </span>
          </Tooltip>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Never')}</span>
        ),
    },
    { title: t('Runs'), dataIndex: 'fireCount', width: 70 },
    {
      title: t('Active'),
      key: 'active',
      width: 80,
      render: (_, trigger) => <Switch size="small" checked={trigger.isActive} onChange={(checked) => void toggle(trigger, checked)} />,
    },
    {
      key: 'actions',
      width: 60,
      align: 'right',
      render: (_, trigger) => (
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              { key: 'edit', icon: <EditOutlined />, label: t('Edit'), onClick: () => setForm({ open: true, trigger }) },
              ...(trigger.type === 'webhook' ? [{ key: 'token', icon: <KeyOutlined />, label: t('New token'), onClick: () => confirmRenew(trigger) }] : []),
              { key: 'delete', icon: <DeleteOutlined />, label: t('Delete'), danger: true, onClick: () => confirmDelete(trigger) },
            ],
          }}
        >
          <Button type="text" icon={<MoreOutlined />} aria-label={t('Actions for {name}', { name: trigger.name })} />
        </Dropdown>
      ),
    },
  ];

  const hookUrl = token?.trigger.webhookPath ? `${window.location.origin}${token.trigger.webhookPath}` : '';
  return (
    <div>
      <PageHeader
        title={t('Triggers')}
        description={t('Start tasks when something happens: a file arrives, a mail comes in, another system calls a web address, or someone presses a key combination. The event’s details reach the task as its trigger input.')}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, trigger: null })}>
            {t('New trigger')}
          </Button>
        }
      />
      <RunsBlockedAlert className="mb-4" />
      <Card styles={{ body: { padding: 0 } }}>
        <Table<TriggerDto>
          rowKey="id"
          columns={columns}
          dataSource={triggers ?? []}
          loading={isPending}
          pagination={false}
          onRow={(trigger) => ({ onDoubleClick: () => setForm({ open: true, trigger }) })}
          locale={{
            emptyText: (
              <Empty
                image={<NotificationOutlined style={{ fontSize: 44, color: palette.textSubtle }} />}
                description={t('No triggers yet. Create one to start a task when a file, a mail or a call arrives.')}
              />
            ),
          }}
        />
      </Card>
      <TriggerFormModal open={form.open} trigger={form.trigger} onClose={() => setForm({ open: false, trigger: null })} onToken={setToken} />
      <Modal title={t('Webhook address and token')} open={token !== null} onCancel={() => setToken(null)} footer={<Button onClick={() => setToken(null)}>{t('Done')}</Button>} width={640}>
        <Alert type="warning" showIcon className="mb-4" message={t('Copy the token now: it is not shown again. A new one can be created at any time.')} />
        <div className="flex flex-col gap-3">
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Address')}</div>
            <Typography.Text copyable code>
              {hookUrl}
            </Typography.Text>
          </div>
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Token (header X-Botream-Token, or ?token=)')}</div>
            <Typography.Text copyable code>
              {token?.webhookToken ?? ''}
            </Typography.Text>
          </div>
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Example')}</div>
            <Typography.Paragraph copyable code style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
              {`curl -X POST "${hookUrl}" -H "X-Botream-Token: ${token?.webhookToken ?? ''}" -H "Content-Type: application/json" -d "{\\"orderNo\\": \\"A-17\\"}"`}
            </Typography.Paragraph>
          </div>
        </div>
      </Modal>
    </div>
  );
}
