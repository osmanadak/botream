import { useState } from 'react';
import { App, Badge, Button, Card, Dropdown, Empty, Form, Input, Modal, Select, Table, Tabs, Tag, Tooltip, type MenuProps, type TableProps } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  PoweroffOutlined,
  SelectOutlined,
  StopOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { AdminAgentDto, AgentApprovalStatus, AgentGroupDto, SaveAgentGroupRequest } from '@botream/shared';
import { AgentModeTag } from '@/components/Common/AgentModeTag';
import { PageHeader } from '@/components/Common/PageHeader';
import { useAdminAgents, useAgentGroupMutations, useAgentGroups, useAgentMutations, useAgentOwners } from '@/hooks/useAdmin';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';
import { t } from '@/i18n';
import { InstallAgentButton, isOlderVersion, useAgentInstaller } from './InstallAgentButton';

const STATUS_DOT: Record<AdminAgentDto['status'], string> = { Online: palette.success, Busy: palette.warning, Offline: '#d0d5dd', Error: palette.danger };

const STATUS_LABEL: Record<AdminAgentDto['status'], string> = { Online: t('Online'), Busy: t('Busy'), Offline: t('Offline'), Error: t('Error') };

const APPROVAL_TAG: Record<AgentApprovalStatus, { color: string; label: string }> = {
  Approved: { color: 'success', label: t('Approved') },
  Pending: { color: 'warning', label: t('Waiting for approval') },
  Rejected: { color: 'error', label: t('Rejected') },
};

/** Who a workstation agent belongs to: only they (and agent managers) run tasks and capture on it. */
function OwnerModal({ agent, onClose }: { agent: AdminAgentDto | null; onClose: () => void }) {
  const { message } = App.useApp();
  const { data: users = [], isPending } = useAgentOwners(agent !== null);
  const { access } = useAgentMutations();
  const [owner, setOwner] = useState<number | null | undefined>(undefined);
  const chosen = owner === undefined ? (agent?.owner?.id ?? null) : owner;
  const close = () => {
    setOwner(undefined);
    onClose();
  };

  const save = async () => {
    if (!agent) return;
    try {
      await access.mutateAsync({ id: agent.id, request: { ownerUserId: chosen } });
      message.success(chosen === null ? t('{name} has no owner now', { name: agent.name }) : t('Owner of {name} saved', { name: agent.name }));
      close();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      title={agent ? t('Owner of {name}', { name: agent.name }) : ''}
      open={agent !== null}
      onCancel={close}
      onOk={() => void save()}
      okText={t('Save')}
      okButtonProps={{ loading: access.isPending }}
      destroyOnHidden
    >
      <p style={{ color: palette.textMuted }}>
        {t('Tasks run on a workstation as the person signed in there, on their desktop and in their browser. Only its owner and agent managers run tasks and capture elements on it.')}
      </p>
      <Select<number | null>
        className="w-full"
        showSearch
        loading={isPending}
        optionFilterProp="label"
        value={chosen}
        onChange={(value) => setOwner(value ?? null)}
        allowClear
        placeholder={t('No owner (agent managers only)')}
        options={users.map((user) => ({ value: user.id, label: user.name ? `${user.name} (${user.username})` : user.username }))}
      />
    </Modal>
  );
}

function AgentsTab() {
  const { message, modal } = App.useApp();
  const { data: agents = [], isPending } = useAdminAgents();
  const { update, wake, access, resetIdentity } = useAgentMutations();
  const [ownerOf, setOwnerOf] = useState<AdminAgentDto | null>(null);
  const latest = useAgentInstaller().data?.version;
  const pendingCount = agents.filter((agent) => agent.isActive && agent.approvalStatus === 'Pending').length;

  const change = async (agent: AdminAgentDto, request: Parameters<typeof update.mutateAsync>[0]['request'], done: string) => {
    try {
      await update.mutateAsync({ id: agent.id, request });
      message.success(done);
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirm = (agent: AdminAgentDto, kind: 'reject' | 'deactivate') =>
    modal.confirm({
      title: kind === 'reject' ? t('Reject {name}?', { name: agent.name }) : t('Deactivate {name}?', { name: agent.name }),
      content:
        kind === 'reject'
          ? t('The agent is disconnected at once and may not connect again. A task it is running fails.')
          : t('The agent is disconnected at once and no longer runs tasks. You can activate it again later.'),
      okText: kind === 'reject' ? t('Reject') : t('Deactivate'),
      okButtonProps: { danger: true },
      onOk: () =>
        kind === 'reject'
          ? change(agent, { approvalStatus: 'Rejected' }, t('{name} was rejected', { name: agent.name }))
          : change(agent, { isActive: false }, t('{name} was deactivated', { name: agent.name })),
    });

  const wakeUp = async (agent: AdminAgentDto) => {
    try {
      const result = await wake.mutateAsync(agent.id);
      message.success(
        result.relays === 0
          ? t('Wake-on-LAN sent to {name}. It connects once Windows has started.', { name: agent.name })
          : result.relays === 1
            ? t('Wake-on-LAN sent to {name} (also through 1 agent of its network). It connects once Windows has started.', { name: agent.name })
            : t('Wake-on-LAN sent to {name} (also through {count} agents of its network). It connects once Windows has started.', {
                name: agent.name,
                count: result.relays,
              }),
      );
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const setCapture = async (agent: AdminAgentDto, allowCapture: boolean) => {
    try {
      await access.mutateAsync({ id: agent.id, request: { allowCapture } });
      message.success(allowCapture ? t('People who edit tasks may now capture on {name}', { name: agent.name }) : t('Only agent managers capture on {name} now', { name: agent.name }));
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmReset = (agent: AdminAgentDto) =>
    modal.confirm({
      title: t('Reset the identity of {name}?', { name: agent.name }),
      content: t(
        'The agent is disconnected. Its next connection is trusted and gets a new secret. Do this after reinstalling the agent, or when it is refused because its identity does not match and you are sure it is the real machine.',
      ),
      okText: t('Reset identity'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await resetIdentity.mutateAsync(agent.id);
          message.success(t('The identity of {name} was reset', { name: agent.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const actions = (agent: AdminAgentDto): MenuProps['items'] => [
    agent.mode === 'workstation'
      ? { key: 'owner', icon: <UserOutlined />, label: t('Set owner…'), onClick: () => setOwnerOf(agent) }
      : agent.allowCapture
        ? { key: 'capture', icon: <SelectOutlined />, label: t('Stop allowing capture'), onClick: () => void setCapture(agent, false) }
        : { key: 'capture', icon: <SelectOutlined />, label: t('Allow capture by task editors'), onClick: () => void setCapture(agent, true) },
    { key: 'identity', icon: <KeyOutlined />, label: t('Reset identity'), disabled: agent.identity === 'legacy', onClick: () => confirmReset(agent) },
    { type: 'divider' as const },
    ...(agent.isActive && agent.status === 'Offline'
      ? [
          {
            key: 'wake',
            icon: <PoweroffOutlined />,
            label: agent.canWake ? t('Wake (Wake-on-LAN)') : <Tooltip title={t('The agent has not reported a wired network card yet')}>{t('Wake (Wake-on-LAN)')}</Tooltip>,
            disabled: !agent.canWake,
            onClick: () => void wakeUp(agent),
          },
          { type: 'divider' as const },
        ]
      : []),
    ...(agent.approvalStatus !== 'Approved'
      ? [{ key: 'approve', icon: <CheckOutlined />, label: t('Approve'), onClick: () => void change(agent, { approvalStatus: 'Approved' }, t('{name} was approved', { name: agent.name })) }]
      : []),
    ...(agent.approvalStatus !== 'Rejected'
      ? [{ key: 'reject', icon: <CloseOutlined />, label: t('Reject'), danger: true, onClick: () => confirm(agent, 'reject') }]
      : []),
    { type: 'divider' as const },
    agent.isActive
      ? { key: 'deactivate', icon: <StopOutlined />, label: t('Deactivate'), danger: true, onClick: () => confirm(agent, 'deactivate') }
      : { key: 'activate', icon: <PlayCircleOutlined />, label: t('Activate'), onClick: () => void change(agent, { isActive: true }, t('{name} was activated', { name: agent.name })) },
  ];

  const columns: TableProps<AdminAgentDto>['columns'] = [
    {
      title: t('Agent'),
      key: 'agent',
      render: (_, agent) => (
        <div className="flex items-center gap-3">
          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_DOT[agent.status] }} title={STATUS_LABEL[agent.status]} />
          <div className="min-w-0 leading-tight">
            <div style={{ fontWeight: 600, color: agent.isActive ? palette.textStrong : palette.textSubtle }}>{agent.name}</div>
            <div style={{ color: palette.textMuted, fontSize: 12.5 }}>
              {[agent.machineName, agent.ipAddress].filter(Boolean).join(' · ') || '–'}
            </div>
          </div>
        </div>
      ),
    },
    {
      title: t('Status'),
      key: 'status',
      width: 190,
      render: (_, agent) =>
        !agent.isActive ? (
          <Tag>{t('Deactivated')}</Tag>
        ) : agent.approvalStatus !== 'Approved' ? (
          <Tag color={APPROVAL_TAG[agent.approvalStatus].color}>{APPROVAL_TAG[agent.approvalStatus].label}</Tag>
        ) : agent.currentExecution ? (
          <span style={{ color: palette.warning }}>{t('Running {task}', { task: agent.currentExecution.taskName })}</span>
        ) : (
          <span style={{ color: agent.status === 'Offline' ? palette.textSubtle : palette.text }}>{agent.status === 'Offline' ? t('Offline') : t('Idle')}</span>
        ),
    },
    {
      title: t('Mode'),
      key: 'mode',
      width: 150,
      render: (_, agent) => <AgentModeTag mode={agent.mode} />,
    },
    {
      title: t('Access'),
      key: 'access',
      width: 190,
      render: (_, agent) =>
        agent.mode === 'workstation' ? (
          agent.owner ? (
            <span className="inline-flex items-center gap-1.5" style={{ color: palette.text }}>
              <UserOutlined style={{ color: palette.textSubtle }} /> {agent.owner.username}
            </span>
          ) : (
            <Tooltip title={t('Without an owner only agent managers run tasks and capture on it. Set its owner in the menu.')}>
              <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                {t('No owner')}
              </Tag>
            </Tooltip>
          )
        ) : agent.allowCapture ? (
          <Tooltip title={t('People who edit tasks may capture elements on this robot.')}>
            <Tag style={{ marginInlineEnd: 0 }}>{t('Capture allowed')}</Tag>
          </Tooltip>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Agent managers capture')}</span>
        ),
    },
    {
      title: t('Groups'),
      dataIndex: 'groups',
      render: (groups: AdminAgentDto['groups']) =>
        groups.length === 0 ? <span style={{ color: palette.textSubtle }}>–</span> : groups.map((group) => <Tag key={group.id}>{group.name}</Tag>),
    },
    {
      title: t('Version'),
      key: 'version',
      width: 210,
      render: (_, agent) => (
        <span className="inline-flex items-center gap-2">
          <Tooltip title={agent.osVersion}>
            <span style={{ color: palette.textMuted }}>{agent.agentVersion ?? '–'}</span>
          </Tooltip>
          {agent.identity === 'legacy' && agent.isActive && (
            <Tooltip title={t('This agent is too old for its own secret: anyone with its registration token and machine key can stand in for it. Update it.')}>
              <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                {t('Unprotected identity')}
              </Tag>
            </Tooltip>
          )}
          {latest && agent.agentVersion && isOlderVersion(agent.agentVersion, latest) && (
            <Tooltip title={t('This server offers {version}. Installed agents update themselves while idle, unless automatic updates are off in Settings.', { version: latest })}>
              <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                {t('Update to {version}', { version: latest })}
              </Tag>
            </Tooltip>
          )}
        </span>
      ),
    },
    { title: t('Runs'), dataIndex: 'executionCount', width: 80, align: 'right' },
    {
      title: t('Last seen'),
      key: 'seen',
      width: 140,
      render: (_, agent) =>
        agent.status !== 'Offline' ? (
          <span style={{ color: palette.success }}>{t('Now')}</span>
        ) : agent.lastHeartbeatAt ? (
          <Tooltip title={formatDateTime(agent.lastHeartbeatAt)}>
            <span style={{ color: palette.textMuted }}>{formatRelativeTime(agent.lastHeartbeatAt)}</span>
          </Tooltip>
        ) : (
          '–'
        ),
    },
    {
      key: 'actions',
      width: 150,
      align: 'right',
      render: (_, agent) => (
        <div className="flex items-center justify-end gap-1">
          {agent.isActive && agent.approvalStatus === 'Pending' && (
            <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => void change(agent, { approvalStatus: 'Approved' }, t('{name} was approved', { name: agent.name }))}>
              {t('Approve')}
            </Button>
          )}
          <Dropdown menu={{ items: actions(agent) }} trigger={['click']} placement="bottomRight">
            <Button type="text" icon={<MoreOutlined />} aria-label={t('Actions for {name}', { name: agent.name })} />
          </Dropdown>
        </div>
      ),
    },
  ];

  return (
    <Card styles={{ body: { padding: 0 } }}>
      {pendingCount > 0 && (
        <div className="px-5 py-3" style={{ background: '#fffaeb', color: '#b54708', borderBottom: `1px solid ${palette.border}`, fontSize: 13.5 }}>
          {pendingCount === 1
            ? t('1 agent is waiting for approval. Until approved, no task runs on them.')
            : t('{count} agents are waiting for approval. Until approved, no task runs on them.', { count: pendingCount })}
        </div>
      )}
      <Table<AdminAgentDto>
        rowKey="id"
        columns={columns}
        dataSource={agents}
        loading={isPending}
        pagination={false}
        rowClassName={(agent) => (agent.isActive ? '' : 'opacity-60')}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No agent has connected yet')} /> }}
      />
      <OwnerModal agent={ownerOf} onClose={() => setOwnerOf(null)} />
    </Card>
  );
}

function GroupModal({ open, group, onClose }: { open: boolean; group: AgentGroupDto | null; onClose: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<SaveAgentGroupRequest>();
  const { data: agents = [] } = useAdminAgents();
  const { create, update } = useAgentGroupMutations();

  const submit = async (values: SaveAgentGroupRequest) => {
    try {
      if (group) await update.mutateAsync({ id: group.id, request: values });
      else await create.mutateAsync(values);
      message.success(group ? t('Group saved') : t('Group created'));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      title={group ? t('Edit {name}', { name: group.name }) : t('New agent group')}
      open={open}
      onCancel={onClose}
      okText={group ? t('Save') : t('Create')}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        preserve={false}
        initialValues={{ name: group?.name ?? '', description: group?.description ?? '', agentIds: group?.agents.map((agent) => agent.id) ?? [] }}
        onFinish={(values) => void submit(values)}
      >
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, whitespace: true, message: t('Enter a name') }]}>
          <Input maxLength={100} placeholder={t('Finance robots')} autoFocus />
        </Form.Item>
        <Form.Item name="description" label={t('Description')}>
          <Input.TextArea maxLength={500} rows={2} placeholder={t('What these agents are for')} />
        </Form.Item>
        <Form.Item name="agentIds" label={t('Agents')} extra={t('A schedule that targets this group runs on the first free, online member.')}>
          <Select
            mode="multiple"
            placeholder={t('Choose agents')}
            optionFilterProp="label"
            options={agents.map((agent) => ({
              value: agent.id,
              label: agent.name,
              disabled: !agent.isActive || agent.approvalStatus === 'Rejected',
            }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function GroupsTab() {
  const { message, modal } = App.useApp();
  const { data: groups = [], isPending } = useAgentGroups();
  const { remove } = useAgentGroupMutations();
  const [editing, setEditing] = useState<{ open: boolean; group: AgentGroupDto | null }>({ open: false, group: null });

  const confirmDelete = (group: AgentGroupDto) =>
    modal.confirm({
      title: t('Delete {name}?', { name: group.name }),
      content: t('The agents stay; only the group is removed.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(group.id);
          message.success(t('Group deleted'));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<AgentGroupDto>['columns'] = [
    {
      title: t('Group'),
      key: 'group',
      render: (_, group) => (
        <div className="leading-tight">
          <div style={{ fontWeight: 600, color: palette.textStrong }}>{group.name}</div>
          {group.description && <div style={{ color: palette.textMuted, fontSize: 12.5 }}>{group.description}</div>}
        </div>
      ),
    },
    {
      title: t('Agents'),
      dataIndex: 'agents',
      render: (agents: AgentGroupDto['agents']) =>
        agents.length === 0 ? <span style={{ color: palette.textSubtle }}>{t('No agents')}</span> : agents.map((agent) => <Tag key={agent.id}>{agent.name}</Tag>),
    },
    { title: t('Schedules'), dataIndex: 'scheduleCount', width: 110, align: 'right' },
    { title: t('Created by'), dataIndex: 'createdBy', width: 140 },
    {
      key: 'actions',
      width: 96,
      align: 'right',
      render: (_, group) => (
        <div className="flex justify-end gap-1">
          <Tooltip title={t('Edit')}>
            <Button type="text" icon={<EditOutlined />} onClick={() => setEditing({ open: true, group })} aria-label={t('Edit {name}', { name: group.name })} />
          </Tooltip>
          <Tooltip title={group.scheduleCount > 0 ? t('Schedules still run on this group') : t('Delete')}>
            <Button type="text" danger icon={<DeleteOutlined />} disabled={group.scheduleCount > 0} onClick={() => confirmDelete(group)} aria-label={t('Delete {name}', { name: group.name })} />
          </Tooltip>
        </div>
      ),
    },
  ];

  return (
    <Card
      styles={{ body: { padding: 0 } }}
      title={<span style={{ fontWeight: 500, fontSize: 13.5, color: palette.textMuted }}>{t('Groups let a schedule run on whichever of several agents is free.')}</span>}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ open: true, group: null })}>
          {t('New group')}
        </Button>
      }
    >
      <Table<AgentGroupDto>
        rowKey="id"
        columns={columns}
        dataSource={groups}
        loading={isPending}
        pagination={false}
        onRow={(group) => ({ onDoubleClick: () => setEditing({ open: true, group }) })}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No groups yet')} /> }}
      />
      <GroupModal open={editing.open} group={editing.group} onClose={() => setEditing({ open: false, group: null })} />
    </Card>
  );
}

export default function AgentsPage() {
  const { data: agents = [] } = useAdminAgents();
  const pending = agents.filter((agent) => agent.isActive && agent.approvalStatus === 'Pending').length;
  return (
    <div>
      <PageHeader
        title={t('Agents')}
        description={t('The machines that run tasks: approve new ones, retire old ones and group them.')}
        actions={<InstallAgentButton />}
      />
      <Tabs
        items={[
          {
            key: 'agents',
            label: (
              <span className="inline-flex items-center gap-2">
                {t('Agents')} <Badge count={pending} size="small" />
              </span>
            ),
            children: <AgentsTab />,
          },
          { key: 'groups', label: t('Groups'), children: <GroupsTab /> },
        ]}
      />
    </div>
  );
}
