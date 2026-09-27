import { useState } from 'react';
import { App, Badge, Button, Card, Dropdown, Empty, Form, Input, Modal, Select, Table, Tabs, Tag, Tooltip, Typography, type MenuProps, type TableProps } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  EditOutlined,
  KeyOutlined,
  MoreOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  StopOutlined,
} from '@ant-design/icons';
import type { AdminAgentDto, AgentApprovalStatus, AgentGroupDto, SaveAgentGroupRequest } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useAdminAgents, useAgentGroupMutations, useAgentGroups, useAgentMutations } from '@/hooks/useAdmin';
import { adminService } from '@/services/adminService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

/** Shows the agent registration token on request (each look is audited), for installing agents. */
function RegistrationTokenButton() {
  const { message } = App.useApp();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const show = async () => {
    setLoading(true);
    try {
      setToken(await adminService.agentRegistrationToken());
    } catch (error) {
      message.error(getErrorMessage(error, 'The token could not be loaded'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Button icon={<KeyOutlined />} loading={loading} onClick={() => void show()}>
        Registration token
      </Button>
      <Modal open={token !== undefined} title="Agent registration token" footer={null} onCancel={() => setToken(undefined)} destroyOnHidden>
        {token ? (
          <>
            <p style={{ color: palette.textMuted }}>Enter it with this server's address when installing an agent on a client machine.</p>
            <Typography.Paragraph copyable={{ text: token }} className="rounded-lg px-3 py-2" style={{ background: '#f8f9fb', fontFamily: "'Cascadia Code', Consolas, monospace", wordBreak: 'break-all' }}>
              {token}
            </Typography.Paragraph>
          </>
        ) : (
          <p style={{ color: palette.textMuted }}>No token is configured on the server, so agents cannot connect.</p>
        )}
      </Modal>
    </>
  );
}

const STATUS_DOT: Record<AdminAgentDto['status'], string> = { Online: palette.success, Busy: palette.warning, Offline: '#d0d5dd', Error: palette.danger };

const APPROVAL_TAG: Record<AgentApprovalStatus, { color: string; label: string }> = {
  Approved: { color: 'success', label: 'Approved' },
  Pending: { color: 'warning', label: 'Waiting for approval' },
  Rejected: { color: 'error', label: 'Rejected' },
};

function AgentsTab() {
  const { message, modal } = App.useApp();
  const { data: agents = [], isPending } = useAdminAgents();
  const { update } = useAgentMutations();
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
      title: kind === 'reject' ? `Reject ${agent.name}?` : `Deactivate ${agent.name}?`,
      content:
        kind === 'reject'
          ? 'The agent is disconnected at once and may not connect again. A task it is running fails.'
          : 'The agent is disconnected at once and no longer runs tasks. You can activate it again later.',
      okText: kind === 'reject' ? 'Reject' : 'Deactivate',
      okButtonProps: { danger: true },
      onOk: () =>
        kind === 'reject'
          ? change(agent, { approvalStatus: 'Rejected' }, `${agent.name} was rejected`)
          : change(agent, { isActive: false }, `${agent.name} was deactivated`),
    });

  const actions = (agent: AdminAgentDto): MenuProps['items'] => [
    ...(agent.approvalStatus !== 'Approved'
      ? [{ key: 'approve', icon: <CheckOutlined />, label: 'Approve', onClick: () => void change(agent, { approvalStatus: 'Approved' }, `${agent.name} was approved`) }]
      : []),
    ...(agent.approvalStatus !== 'Rejected'
      ? [{ key: 'reject', icon: <CloseOutlined />, label: 'Reject', danger: true, onClick: () => confirm(agent, 'reject') }]
      : []),
    { type: 'divider' as const },
    agent.isActive
      ? { key: 'deactivate', icon: <StopOutlined />, label: 'Deactivate', danger: true, onClick: () => confirm(agent, 'deactivate') }
      : { key: 'activate', icon: <PlayCircleOutlined />, label: 'Activate', onClick: () => void change(agent, { isActive: true }, `${agent.name} was activated`) },
  ];

  const columns: TableProps<AdminAgentDto>['columns'] = [
    {
      title: 'Agent',
      key: 'agent',
      render: (_, agent) => (
        <div className="flex items-center gap-3">
          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_DOT[agent.status] }} title={agent.status} />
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
      title: 'Status',
      key: 'status',
      width: 190,
      render: (_, agent) =>
        !agent.isActive ? (
          <Tag>Deactivated</Tag>
        ) : agent.approvalStatus !== 'Approved' ? (
          <Tag color={APPROVAL_TAG[agent.approvalStatus].color}>{APPROVAL_TAG[agent.approvalStatus].label}</Tag>
        ) : agent.currentExecution ? (
          <span style={{ color: palette.warning }}>Running {agent.currentExecution.taskName}</span>
        ) : (
          <span style={{ color: agent.status === 'Offline' ? palette.textSubtle : palette.text }}>{agent.status === 'Offline' ? 'Offline' : 'Idle'}</span>
        ),
    },
    {
      title: 'Groups',
      dataIndex: 'groups',
      render: (groups: AdminAgentDto['groups']) =>
        groups.length === 0 ? <span style={{ color: palette.textSubtle }}>–</span> : groups.map((group) => <Tag key={group.id}>{group.name}</Tag>),
    },
    {
      title: 'Version',
      key: 'version',
      width: 150,
      render: (_, agent) => (
        <Tooltip title={agent.osVersion}>
          <span style={{ color: palette.textMuted }}>{agent.agentVersion ?? '–'}</span>
        </Tooltip>
      ),
    },
    { title: 'Runs', dataIndex: 'executionCount', width: 80, align: 'right' },
    {
      title: 'Last seen',
      key: 'seen',
      width: 140,
      render: (_, agent) =>
        agent.status !== 'Offline' ? (
          <span style={{ color: palette.success }}>Now</span>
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
            <Button size="small" type="primary" icon={<CheckOutlined />} onClick={() => void change(agent, { approvalStatus: 'Approved' }, `${agent.name} was approved`)}>
              Approve
            </Button>
          )}
          <Dropdown menu={{ items: actions(agent) }} trigger={['click']} placement="bottomRight">
            <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${agent.name}`} />
          </Dropdown>
        </div>
      ),
    },
  ];

  return (
    <Card styles={{ body: { padding: 0 } }}>
      {pendingCount > 0 && (
        <div className="px-5 py-3" style={{ background: '#fffaeb', color: '#b54708', borderBottom: `1px solid ${palette.border}`, fontSize: 13.5 }}>
          {pendingCount} {pendingCount === 1 ? 'agent is' : 'agents are'} waiting for approval. Until approved, no task runs on them.
        </div>
      )}
      <Table<AdminAgentDto>
        rowKey="id"
        columns={columns}
        dataSource={agents}
        loading={isPending}
        pagination={false}
        rowClassName={(agent) => (agent.isActive ? '' : 'opacity-60')}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No agent has connected yet" /> }}
      />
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
      message.success(group ? 'Group saved' : 'Group created');
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  return (
    <Modal
      title={group ? `Edit ${group.name}` : 'New agent group'}
      open={open}
      onCancel={onClose}
      okText={group ? 'Save' : 'Create'}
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
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Enter a name' }]}>
          <Input maxLength={100} placeholder="Finance robots" autoFocus />
        </Form.Item>
        <Form.Item name="description" label="Description">
          <Input.TextArea maxLength={500} rows={2} placeholder="What these agents are for" />
        </Form.Item>
        <Form.Item name="agentIds" label="Agents" extra="A schedule that targets this group runs on the first free, online member.">
          <Select
            mode="multiple"
            placeholder="Choose agents"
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
      title: `Delete ${group.name}?`,
      content: 'The agents stay; only the group is removed.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(group.id);
          message.success('Group deleted');
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<AgentGroupDto>['columns'] = [
    {
      title: 'Group',
      key: 'group',
      render: (_, group) => (
        <div className="leading-tight">
          <div style={{ fontWeight: 600, color: palette.textStrong }}>{group.name}</div>
          {group.description && <div style={{ color: palette.textMuted, fontSize: 12.5 }}>{group.description}</div>}
        </div>
      ),
    },
    {
      title: 'Agents',
      dataIndex: 'agents',
      render: (agents: AgentGroupDto['agents']) =>
        agents.length === 0 ? <span style={{ color: palette.textSubtle }}>No agents</span> : agents.map((agent) => <Tag key={agent.id}>{agent.name}</Tag>),
    },
    { title: 'Schedules', dataIndex: 'scheduleCount', width: 110, align: 'right' },
    { title: 'Created by', dataIndex: 'createdBy', width: 140 },
    {
      key: 'actions',
      width: 96,
      align: 'right',
      render: (_, group) => (
        <div className="flex justify-end gap-1">
          <Tooltip title="Edit">
            <Button type="text" icon={<EditOutlined />} onClick={() => setEditing({ open: true, group })} aria-label={`Edit ${group.name}`} />
          </Tooltip>
          <Tooltip title={group.scheduleCount > 0 ? 'Schedules still run on this group' : 'Delete'}>
            <Button type="text" danger icon={<DeleteOutlined />} disabled={group.scheduleCount > 0} onClick={() => confirmDelete(group)} aria-label={`Delete ${group.name}`} />
          </Tooltip>
        </div>
      ),
    },
  ];

  return (
    <Card
      styles={{ body: { padding: 0 } }}
      title={<span style={{ fontWeight: 500, fontSize: 13.5, color: palette.textMuted }}>Groups let a schedule run on whichever of several agents is free.</span>}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ open: true, group: null })}>
          New group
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
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No groups yet" /> }}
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
        title="Agents"
        description="The machines that run tasks: approve new ones, retire old ones and group them."
        actions={<RegistrationTokenButton />}
      />
      <Tabs
        items={[
          {
            key: 'agents',
            label: (
              <span className="inline-flex items-center gap-2">
                Agents <Badge count={pending} size="small" />
              </span>
            ),
            children: <AgentsTab />,
          },
          { key: 'groups', label: 'Groups', children: <GroupsTab /> },
        ]}
      />
    </div>
  );
}
