import { useMemo, useState } from 'react';
import { App, Button, Card, Empty, Input, Space, Table, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, GlobalOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { humanizeIdentifier, type GlobalValueDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { GlobalValueFormModal } from '@/components/GlobalValues/GlobalValueFormModal';
import { describeValue } from '@/components/Variables/values/valueModel';
import { useGlobalValueMutations, useGlobalValues } from '@/hooks/useGlobalValues';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12.5 };

/** The value as one short line: text as it is, collections summarized. */
function preview(global: GlobalValueDto): string {
  if (global.type === 'string') return global.value === '' ? '(empty)' : global.value;
  return describeValue(global.type, global.value) ?? global.value;
}

export default function GlobalValuesPage() {
  const { message, modal } = App.useApp();
  const { data: globals, isPending } = useGlobalValues();
  const { remove } = useGlobalValueMutations();
  const [form, setForm] = useState<{ open: boolean; global: GlobalValueDto | null }>({ open: false, global: null });
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (globals ?? []).filter((global) => !needle || global.name.toLowerCase().includes(needle) || (global.description ?? '').toLowerCase().includes(needle));
  }, [globals, search]);

  const confirmDelete = (global: GlobalValueDto) =>
    modal.confirm({
      title: `Delete ${global.name}?`,
      content: `Tasks that read $Global.${global.name}$ will fail until it exists again.`,
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(global.id);
          message.success(`${global.name} deleted`);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<GlobalValueDto>['columns'] = [
    {
      title: 'Name',
      key: 'name',
      render: (_, global) => (
        <div className="min-w-0">
          <div style={{ ...MONOSPACE, color: '#b45309' }}>{`$Global.${global.name}$`}</div>
          {global.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{global.description}</div>}
        </div>
      ),
    },
    { title: 'Type', dataIndex: 'type', width: 120, render: (type: string) => <Tag bordered={false}>{humanizeIdentifier(type)}</Tag> },
    {
      title: 'Value',
      key: 'value',
      render: (_, global) => (
        <Tooltip title={global.value.length > 60 ? <span style={{ whiteSpace: 'pre-wrap' }}>{global.value.slice(0, 2000)}</span> : undefined}>
          <span className="block max-w-md truncate" style={MONOSPACE}>
            {preview(global)}
          </span>
        </Tooltip>
      ),
    },
    {
      title: 'Changed',
      key: 'updated',
      width: 170,
      render: (_, global) => (
        <span style={{ color: palette.textMuted }}>
          {formatRelativeTime(global.updatedAt)}
          {global.updatedBy && ` · ${global.updatedBy}`}
        </span>
      ),
    },
    {
      title: '',
      key: 'actions',
      width: 100,
      render: (_, global) => (
        <Space size={0}>
          <Tooltip title="Edit">
            <Button type="text" icon={<EditOutlined />} onClick={() => setForm({ open: true, global })} aria-label="Edit" />
          </Tooltip>
          <Tooltip title="Delete">
            <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmDelete(global)} aria-label="Delete" />
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Global values"
        description="Values every task reads as $Global.Name$ — folders, addresses, limits, lists — kept in one place, so changing them needs no task edits. Runs get the values of the moment they start. Keep passwords in vaults."
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, global: null })}>
            New global value
          </Button>
        }
      />
      <div className="mb-3">
        <Input allowClear prefix={<SearchOutlined />} placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} className="max-w-xs" />
      </div>
      <Card styles={{ body: { padding: 0 } }}>
        <Table<GlobalValueDto>
          rowKey="id"
          columns={columns}
          dataSource={visible}
          loading={isPending}
          pagination={false}
          onRow={(global) => ({ onDoubleClick: () => setForm({ open: true, global }) })}
          locale={{
            emptyText: (
              <Empty
                image={<GlobalOutlined style={{ fontSize: 44, color: palette.textSubtle }} />}
                description="No global values yet. Create one, then use it in any task as $Global.Name$."
              />
            ),
          }}
        />
      </Card>
      <GlobalValueFormModal open={form.open} global={form.global} onClose={() => setForm({ open: false, global: null })} />
    </div>
  );
}
