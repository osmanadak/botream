import { useState } from 'react';
import { Card, DatePicker, Input, Select, Table, Tooltip, type TableProps } from 'antd';
import { SearchOutlined } from '@ant-design/icons';
import type { Dayjs } from 'dayjs';
import type { AuditLogDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useAuditFacets, useAuditLogs } from '@/hooks/useAdmin';
import { palette } from '@/theme/themeConfig';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

const PAGE_SIZE = 50;

/** SETTINGS_UPDATE → Settings update */
function humanizeAction(action: string): string {
  const words = action.toLowerCase().split('_');
  return words.map((word, index) => (index === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word)).join(' ');
}

/** Failed and denied actions stand out. */
function actionTone(action: string): { color: string; background: string } {
  if (/FAILED|DENIED|REJECT|REUSE/.test(action)) return { color: '#b42318', background: '#fef3f2' };
  if (/DELETE|DEACTIVATE|CANCEL/.test(action)) return { color: '#b54708', background: '#fffaeb' };
  if (/CREATE|APPROVE|ACTIVATE|SUCCESS|START/.test(action)) return { color: '#067647', background: '#ecfdf3' };
  return { color: '#42525f', background: '#edf0f3' };
}

function DetailsView({ details }: { details: Record<string, unknown> }) {
  return (
    <div className="grid gap-x-6 gap-y-1 py-1" style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)', fontSize: 13 }}>
      {Object.entries(details).map(([key, value]) => (
        <div key={key} className="contents">
          <span style={{ color: palette.textMuted }}>{key}</span>
          <code className="break-all" style={{ color: palette.textStrong }}>
            {typeof value === 'string' ? value : JSON.stringify(value)}
          </code>
        </div>
      ))}
    </div>
  );
}

export default function AuditLogPage() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [action, setAction] = useState<string | undefined>();
  const [entityType, setEntityType] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const { data: facets } = useAuditFacets();
  const { data, isFetching } = useAuditLogs({
    page,
    pageSize,
    ...(action ? { action } : {}),
    ...(entityType ? { entityType } : {}),
    ...(search ? { search } : {}),
    ...(range?.[0] ? { from: range[0].startOf('day').toISOString() } : {}),
    ...(range?.[1] ? { to: range[1].endOf('day').toISOString() } : {}),
  });

  const columns: TableProps<AuditLogDto>['columns'] = [
    {
      title: 'When',
      dataIndex: 'timestamp',
      width: 150,
      render: (value: string) => (
        <Tooltip title={formatDateTime(value)}>
          <span style={{ color: palette.textMuted }}>{formatRelativeTime(value)}</span>
        </Tooltip>
      ),
    },
    {
      title: 'Action',
      dataIndex: 'action',
      width: 250,
      render: (value: string) => (
        <span className="inline-flex rounded-full px-2.5 py-0.5" style={{ ...actionTone(value), fontSize: 12, fontWeight: 500 }}>
          {humanizeAction(value)}
        </span>
      ),
    },
    {
      title: 'User',
      dataIndex: 'username',
      width: 140,
      render: (value: string | null) => value ?? <span style={{ color: palette.textSubtle }}>system</span>,
    },
    {
      title: 'Target',
      key: 'target',
      render: (_, entry) => (
        <span>
          {entry.entityType}
          {entry.entityId && <span style={{ color: palette.textSubtle }}> #{entry.entityId}</span>}
        </span>
      ),
    },
    {
      title: 'Summary',
      dataIndex: 'details',
      ellipsis: true,
      render: (details: Record<string, unknown> | null) =>
        details ? (
          <span style={{ color: palette.textMuted, fontSize: 13 }}>
            {Object.entries(details)
              .slice(0, 3)
              .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
              .join(' · ')}
          </span>
        ) : null,
    },
    { title: 'IP address', dataIndex: 'ipAddress', width: 140, render: (value: string | null) => <span style={{ color: palette.textMuted }}>{value ?? '–'}</span> },
  ];

  const resetPage = () => setPage(1);

  return (
    <div>
      <PageHeader title="Audit log" description="Security-relevant actions: sign-ins, changes, credential use and administration." />
      <Card styles={{ body: { padding: 0 } }}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: palette.textSubtle }} />}
            placeholder="Search id, details or IP"
            style={{ width: 240 }}
            onChange={(event) => {
              setSearch(event.target.value.trim());
              resetPage();
            }}
          />
          <Select
            allowClear
            showSearch
            placeholder="Any action"
            style={{ width: 230 }}
            value={action}
            onChange={(value) => {
              setAction(value);
              resetPage();
            }}
            options={(facets?.actions ?? []).map((value) => ({ value, label: humanizeAction(value) }))}
          />
          <Select
            allowClear
            placeholder="Any target"
            style={{ width: 170 }}
            value={entityType}
            onChange={(value) => {
              setEntityType(value);
              resetPage();
            }}
            options={(facets?.entityTypes ?? []).map((value) => ({ value, label: value }))}
          />
          <DatePicker.RangePicker
            value={range}
            onChange={(value) => {
              setRange(value);
              resetPage();
            }}
            allowEmpty={[true, true]}
          />
        </div>
        <Table<AuditLogDto>
          rowKey="id"
          size="middle"
          columns={columns}
          dataSource={data?.items ?? []}
          loading={isFetching && !data}
          expandable={{
            rowExpandable: (entry) => entry.details !== null,
            expandedRowRender: (entry) => (entry.details ? <DetailsView details={entry.details} /> : null),
          }}
          pagination={{
            current: page,
            pageSize,
            total: data?.total ?? 0,
            showSizeChanger: true,
            pageSizeOptions: [20, 50, 100, 200],
            showTotal: (total) => `${total} entries`,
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
