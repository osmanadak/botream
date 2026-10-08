import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, App, Button, Card, Dropdown, Empty, Modal, Switch, Table, Tag, Tooltip, Typography, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, KeyOutlined, MoreOutlined, NotificationOutlined, PlusOutlined } from '@ant-design/icons';
import type { TriggerDto, TriggerWithToken } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { TRIGGER_TYPE_VIEW, TriggerFormModal } from '@/components/Triggers/TriggerFormModal';
import { useTriggerMutations, useTriggers } from '@/hooks/useTriggers';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

const LAST_STATUS: Record<NonNullable<TriggerDto['lastStatus']>, { color: string; label: string }> = {
  Started: { color: 'success', label: 'Started' },
  Queued: { color: 'processing', label: 'Waiting for an agent' },
  Failed: { color: 'error', label: 'Problem' },
};

/** What the trigger listens to, in one line. */
function describe(trigger: TriggerDto): string {
  const config = trigger.config as Record<string, string | number | boolean | undefined>;
  switch (trigger.type) {
    case 'file':
      return `${String(config.filter ?? '*.*')} ${config.event === 'changed' ? 'changed' : config.event === 'deleted' ? 'deleted' : 'created'} in ${String(config.folder ?? '')}${config.subfolders ? ' (and subfolders)' : ''}`;
    case 'mail':
      return [`${String(config.folder ?? 'INBOX')} on ${String(config.server ?? '')}`, config.fromContains && `from *${String(config.fromContains)}*`, config.subjectContains && `subject *${String(config.subjectContains)}*`]
        .filter(Boolean)
        .join(', ');
    case 'hotkey':
      return String(config.keys ?? '');
    case 'webhook':
      return `POST ${trigger.webhookPath ?? ''}`;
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
      title: `Delete ${trigger.name}?`,
      content: 'The task stays; only this trigger is removed. Past runs keep their history.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(trigger.id);
          message.success(`${trigger.name} deleted`);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const confirmRenew = (trigger: TriggerDto) =>
    modal.confirm({
      title: 'Create a new token?',
      content: 'The current token stops working at once: the systems that call this webhook need the new one.',
      okText: 'New token',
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
      title: 'Trigger',
      key: 'name',
      render: (_, trigger) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{trigger.name}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>Runs {trigger.taskName}</div>
        </div>
      ),
    },
    {
      title: 'When',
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
      title: 'Agent',
      key: 'agent',
      render: (_, trigger) => trigger.agentName ?? (trigger.agentGroupName ? `${trigger.agentGroupName} (group)` : <span style={{ color: palette.textMuted }}>Any available</span>),
    },
    {
      title: 'Last event',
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
          <span style={{ color: palette.textSubtle }}>Never</span>
        ),
    },
    { title: 'Runs', dataIndex: 'fireCount', width: 70 },
    {
      title: 'Active',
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
              { key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => setForm({ open: true, trigger }) },
              ...(trigger.type === 'webhook' ? [{ key: 'token', icon: <KeyOutlined />, label: 'New token', onClick: () => confirmRenew(trigger) }] : []),
              { key: 'delete', icon: <DeleteOutlined />, label: 'Delete', danger: true, onClick: () => confirmDelete(trigger) },
            ],
          }}
        >
          <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${trigger.name}`} />
        </Dropdown>
      ),
    },
  ];

  const hookUrl = token?.trigger.webhookPath ? `${window.location.origin}${token.trigger.webhookPath}` : '';
  return (
    <div>
      <PageHeader
        title="Triggers"
        description="Start tasks when something happens: a file arrives, a mail comes in, another system calls a web address, or someone presses a key combination. The event’s details reach the task as its trigger input."
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, trigger: null })}>
            New trigger
          </Button>
        }
      />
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
                description="No triggers yet. Create one to start a task when a file, a mail or a call arrives."
              />
            ),
          }}
        />
      </Card>
      <TriggerFormModal open={form.open} trigger={form.trigger} onClose={() => setForm({ open: false, trigger: null })} onToken={setToken} />
      <Modal title="Webhook address and token" open={token !== null} onCancel={() => setToken(null)} footer={<Button onClick={() => setToken(null)}>Done</Button>} width={640}>
        <Alert type="warning" showIcon className="mb-4" message="Copy the token now: it is not shown again. A new one can be created at any time." />
        <div className="flex flex-col gap-3">
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>Address</div>
            <Typography.Text copyable code>
              {hookUrl}
            </Typography.Text>
          </div>
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>Token (header X-Botream-Token, or ?token=)</div>
            <Typography.Text copyable code>
              {token?.webhookToken ?? ''}
            </Typography.Text>
          </div>
          <div>
            <div style={{ color: palette.textMuted, fontSize: 12 }}>Example</div>
            <Typography.Paragraph copyable code style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>
              {`curl -X POST "${hookUrl}" -H "X-Botream-Token: ${token?.webhookToken ?? ''}" -H "Content-Type: application/json" -d "{\\"orderNo\\": \\"A-17\\"}"`}
            </Typography.Paragraph>
          </div>
        </div>
      </Modal>
    </div>
  );
}
