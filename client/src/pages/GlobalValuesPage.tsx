import { useMemo, useState } from 'react';
import { App, Button, Card, Empty, Input, Space, Table, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, GlobalOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { humanizeIdentifier, type GlobalValueDto } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { GlobalValueFormModal } from '@/components/GlobalValues/GlobalValueFormModal';
import { describeValue } from '@/components/Variables/values/valueModel';
import { useGlobalValueMutations, useGlobalValues } from '@/hooks/useGlobalValues';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

const MONOSPACE = { fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12.5 };

/** The value as one short line: text as it is, collections summarized. */
function preview(global: GlobalValueDto): string {
  if (global.type === 'string') return global.value === '' ? t('(empty)') : global.value;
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
      title: t('Delete {name}?', { name: global.name }),
      content: t('Tasks that read {variable} will fail until it exists again.', { variable: `$Global.${global.name}$` }),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(global.id);
          message.success(t('{name} deleted', { name: global.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<GlobalValueDto>['columns'] = [
    {
      title: t('Name'),
      key: 'name',
      render: (_, global) => (
        <div className="min-w-0">
          <div style={{ ...MONOSPACE, color: '#b45309' }}>{`$Global.${global.name}$`}</div>
          {global.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{global.description}</div>}
        </div>
      ),
    },
    { title: t('Type'), dataIndex: 'type', width: 120, render: (type: string) => <Tag bordered={false}>{humanizeIdentifier(type)}</Tag> },
    {
      title: t('Value'),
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
      title: t('Changed'),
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
          <Tooltip title={t('Edit')}>
            <Button type="text" icon={<EditOutlined />} onClick={() => setForm({ open: true, global })} aria-label={t('Edit')} />
          </Tooltip>
          <Tooltip title={t('Delete')}>
            <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmDelete(global)} aria-label={t('Delete')} />
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Global values')}
        description={t('Values every task reads as $Global.Name$ — folders, addresses, limits, lists — kept in one place, so changing them needs no task edits. Runs get the values of the moment they start. Keep passwords in vaults.')}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, global: null })}>
            {t('New global value')}
          </Button>
        }
      />
      <div className="mb-3">
        <Input allowClear prefix={<SearchOutlined />} placeholder={t('Search')} value={search} onChange={(event) => setSearch(event.target.value)} className="max-w-xs" />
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
                description={t('No global values yet. Create one, then use it in any task as $Global.Name$.')}
              />
            ),
          }}
        />
      </Card>
      <GlobalValueFormModal open={form.open} global={form.global} onClose={() => setForm({ open: false, global: null })} />
    </div>
  );
}
