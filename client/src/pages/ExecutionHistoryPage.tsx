import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Input, Select, Table, Tooltip, type TableProps } from 'antd';
import { ClockCircleOutlined, NotificationOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons';
import { EXECUTION_STATUSES, type ExecutionDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { EXECUTION_STATUS_VIEW, ExecutionStatusTag } from '@/components/Executions/ExecutionStatusTag';
import { useAgents, useExecutionList, useLiveExecutionUpdates } from '@/hooks/useExecutions';
import { palette } from '@/theme/themeConfig';
import { formatDateTime, formatDuration, formatRelativeTime, versionLabel } from '@/utils/format';

const PAGE_SIZE = 20;

export default function ExecutionHistoryPage() {
  const navigate = useNavigate();
  useLiveExecutionUpdates();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<ExecutionDto['status'] | undefined>();
  const [agentId, setAgentId] = useState<number | undefined>();
  const { data: agents = [] } = useAgents();
  const { data, isFetching } = useExecutionList({
    page,
    pageSize,
    ...(search ? { search } : {}),
    ...(status ? { status } : {}),
    ...(agentId ? { agentId } : {}),
  });

  const columns: TableProps<ExecutionDto>['columns'] = [
    {
      title: 'Task',
      key: 'task',
      render: (_, execution) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{execution.taskName}</div>
          <div style={{ color: palette.textSubtle, fontSize: 12 }}>
            #{execution.id} · {versionLabel(execution)}
          </div>
        </div>
      ),
    },
    { title: 'Status', dataIndex: 'status', width: 130, render: (value: ExecutionDto['status'], execution: ExecutionDto) => <ExecutionStatusTag status={value} paused={execution.paused} /> },
    { title: 'Agent', dataIndex: 'agentName' },
    {
      title: 'Started',
      key: 'started',
      width: 150,
      render: (_, execution) => {
        const at = execution.startedAt ?? execution.createdAt;
        return (
          <Tooltip title={formatDateTime(at)}>
            <span style={{ color: palette.textMuted }}>{formatRelativeTime(at)}</span>
          </Tooltip>
        );
      },
    },
    {
      title: 'Duration',
      dataIndex: 'durationMs',
      width: 110,
      render: (value: number | null, execution) =>
        value !== null ? formatDuration(value) : <span style={{ color: palette.textSubtle }}>{execution.status === 'Running' ? 'running…' : '–'}</span>,
    },
    {
      title: 'Started by',
      key: 'by',
      render: (_, execution) =>
        execution.scheduleName ? (
          <span style={{ color: palette.text }}>
            <ClockCircleOutlined style={{ color: palette.textSubtle }} /> {execution.scheduleName}
          </span>
        ) : execution.triggerName ? (
          <span style={{ color: palette.text }}>
            <NotificationOutlined style={{ color: palette.textSubtle }} /> {execution.triggerName}
          </span>
        ) : (
          <span style={{ color: palette.text }}>
            <UserOutlined style={{ color: palette.textSubtle }} /> {execution.triggeredBy ?? '–'}
          </span>
        ),
    },
    {
      title: 'Error',
      dataIndex: 'errorMessage',
      ellipsis: { showTitle: false },
      render: (value: string | null) =>
        value ? (
          <Tooltip title={value} placement="topLeft">
            <span style={{ color: palette.danger }}>{value}</span>
          </Tooltip>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader title="Executions" description="Every task run, newest first. Open one to see its live log." />
      <Card styles={{ body: { padding: 0 } }}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
            placeholder="Search tasks"
            style={{ width: 240 }}
            onChange={(event) => {
              setSearch(event.target.value.trim());
              setPage(1);
            }}
          />
          <Select
            allowClear
            placeholder="Any status"
            style={{ width: 160 }}
            value={status}
            onChange={(value) => {
              setStatus(value);
              setPage(1);
            }}
            options={EXECUTION_STATUSES.map((value) => ({ value, label: EXECUTION_STATUS_VIEW[value].label }))}
          />
          <Select
            allowClear
            placeholder="Any agent"
            style={{ width: 180 }}
            value={agentId}
            onChange={(value) => {
              setAgentId(value);
              setPage(1);
            }}
            options={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
          />
        </div>
        <Table<ExecutionDto>
          rowKey="id"
          columns={columns}
          dataSource={data?.items ?? []}
          loading={isFetching && !data}
          onRow={(execution) => ({ onClick: () => navigate(`/executions/${execution.id}`), style: { cursor: 'pointer' } })}
          pagination={{
            current: page,
            pageSize,
            total: data?.total ?? 0,
            showSizeChanger: true,
            showTotal: (total) => `${total} runs`,
            onChange: (next, size) => {
              setPage(size !== pageSize ? 1 : next);
              setPageSize(size);
            },
          }}
        />
      </Card>
    </div>
  );
}
