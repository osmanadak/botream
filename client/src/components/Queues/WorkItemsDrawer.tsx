import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Drawer, Input, Modal, Segmented, Space, Table, Tag, Tooltip, Typography, type TableProps } from 'antd';
import { DeleteOutlined, PlusOutlined, RedoOutlined } from '@ant-design/icons';
import { WORK_ITEM_STATUSES, type AddWorkItem, type WorkItemDto, type WorkItemStatus, type WorkQueueDto } from '@task1/shared';
import { useQueueMutations, useWorkItems } from '@/hooks/useQueues';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';

const STATUS_COLORS: Record<WorkItemStatus, string> = { New: 'blue', InProgress: 'processing', Completed: 'success', Failed: 'error' };
const STATUS_LABELS: Record<WorkItemStatus, string> = { New: 'New', InProgress: 'In progress', Completed: 'Completed', Failed: 'Failed' };

function preview(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

/** Items typed as JSON: one object (`{"no": "A-1"}`), a list of them, or items with data/reference/priority. */
function parseItems(text: string): AddWorkItem[] {
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.map((entry) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && 'data' in entry) {
      const { data, reference, priority } = entry as { data: unknown; reference?: unknown; priority?: unknown };
      return { data, ...(typeof reference === 'string' ? { reference } : {}), ...(typeof priority === 'number' ? { priority } : {}) };
    }
    return { data: entry };
  });
}

function AddItemsModal({ queue, open, onClose }: { queue: WorkQueueDto; open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const { addItems } = useQueueMutations();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    let items: AddWorkItem[];
    try {
      items = parseItems(text);
    } catch {
      setError('This is not valid JSON');
      return;
    }
    try {
      const results = await addItems.mutateAsync({ id: queue.id, items });
      const added = results.filter((result) => result.added).length;
      message.success(`${added} item${added === 1 ? '' : 's'} added${added < results.length ? `, ${results.length - added} already in the queue (same reference)` : ''}`);
      setText('');
      setError(null);
      onClose();
    } catch (caught) {
      message.error(getErrorMessage(caught));
    }
  };

  return (
    <Modal open={open} title={`Add items to ${queue.name}`} okText="Add" onOk={() => void submit()} onCancel={onClose} confirmLoading={addItems.isPending} width={620} destroyOnHidden>
      <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
        JSON: one item, or a list. An item is the data itself (<code>{'{"invoiceNo": "A-17", "total": 120}'}</code>) or{' '}
        <code>{'{"data": {...}, "reference": "A-17", "priority": 5}'}</code>. Tasks read it as <code>$item.Data.invoiceNo$</code>.
      </Typography.Paragraph>
      <Input.TextArea
        rows={10}
        value={text}
        status={error ? 'error' : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setError(null);
        }}
        placeholder={'[\n  {"data": {"invoiceNo": "A-17", "total": 120}, "reference": "A-17"},\n  {"data": {"invoiceNo": "A-18", "total": 80}, "reference": "A-18"}\n]'}
        style={{ fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12.5 }}
      />
      {error && <div style={{ color: palette.danger, marginTop: 6 }}>{error}</div>}
    </Modal>
  );
}

interface WorkItemsDrawerProps {
  queue: WorkQueueDto | null;
  canManage: boolean;
  onClose: () => void;
}

/** The items of a queue: filter by status, see data and errors, retry failed ones, add new ones. */
export function WorkItemsDrawer({ queue, canManage, onClose }: WorkItemsDrawerProps) {
  const { message, modal } = App.useApp();
  const [status, setStatus] = useState<WorkItemStatus | 'all'>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const { data, isPending } = useWorkItems(queue?.id ?? null, { page, pageSize: 50, ...(status === 'all' ? {} : { status }), ...(search ? { search } : {}) });
  const { retryItem, removeItem } = useQueueMutations();

  const retry = async (item: WorkItemDto) => {
    try {
      await retryItem.mutateAsync({ id: item.queueId, itemId: item.id });
      message.success('The item is back in the queue');
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmRemove = (item: WorkItemDto) =>
    modal.confirm({
      title: 'Delete this item?',
      content: item.reference ? `Item ${item.reference} is removed from the queue.` : 'The item is removed from the queue.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await removeItem.mutateAsync({ id: item.queueId, itemId: item.id });
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<WorkItemDto>['columns'] = [
    {
      title: 'Item',
      key: 'item',
      width: 220,
      render: (_, item) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{item.reference ?? `#${item.id}`}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>
            Added {formatDateTime(item.createdAt)}
            {item.createdBy ? ` by ${item.createdBy}` : ''}
          </div>
        </div>
      ),
    },
    {
      title: 'Status',
      key: 'status',
      width: 150,
      render: (_, item) => (
        <div>
          <Tag color={STATUS_COLORS[item.status]} style={{ marginInlineEnd: 0 }}>
            {STATUS_LABELS[item.status]}
          </Tag>
          {item.attempt > 1 && <div style={{ color: palette.textMuted, fontSize: 12, marginTop: 2 }}>Attempt {item.attempt}</div>}
          {item.priority !== 0 && <div style={{ color: palette.textMuted, fontSize: 12 }}>Priority {item.priority}</div>}
        </div>
      ),
    },
    {
      title: 'Data',
      key: 'data',
      render: (_, item) => (
        <Tooltip title={<pre style={{ margin: 0, maxHeight: 320, overflow: 'auto', fontSize: 12 }}>{JSON.stringify(item.data, null, 2)}</pre>} overlayStyle={{ maxWidth: 520 }}>
          <code style={{ fontSize: 12, color: palette.text, wordBreak: 'break-all' }}>{preview(item.data)}</code>
        </Tooltip>
      ),
    },
    {
      title: 'Outcome',
      key: 'outcome',
      width: 260,
      render: (_, item) =>
        item.errorMessage ? (
          <span style={{ color: palette.danger, fontSize: 12.5 }}>{item.errorMessage}</span>
        ) : item.result !== null && item.result !== undefined ? (
          <code style={{ fontSize: 12, color: palette.textMuted }}>{preview(item.result)}</code>
        ) : item.executionId ? (
          <Link to={`/executions/${item.executionId}`} style={{ fontSize: 12.5 }}>
            Execution #{item.executionId}
          </Link>
        ) : (
          <span style={{ color: palette.textSubtle }}>–</span>
        ),
    },
    ...(canManage
      ? [
          {
            title: '',
            key: 'actions',
            width: 90,
            render: (_: unknown, item: WorkItemDto) => (
              <Space size={0}>
                {item.status === 'Failed' && (
                  <Tooltip title="Back to the queue">
                    <Button type="text" size="small" icon={<RedoOutlined />} onClick={() => void retry(item)} aria-label="Retry" />
                  </Tooltip>
                )}
                {item.status !== 'InProgress' && (
                  <Tooltip title="Delete">
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => confirmRemove(item)} aria-label="Delete" />
                  </Tooltip>
                )}
              </Space>
            ),
          },
        ]
      : []),
  ];

  return (
    <Drawer
      open={queue !== null}
      onClose={onClose}
      width="min(1100px, 95vw)"
      title={queue ? `${queue.name} · items` : ''}
      extra={
        canManage && queue ? (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            Add items
          </Button>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented
          value={status}
          onChange={(value) => {
            setStatus(value as WorkItemStatus | 'all');
            setPage(1);
          }}
          options={[
            { value: 'all', label: 'All' },
            ...WORK_ITEM_STATUSES.map((value) => ({ value, label: `${STATUS_LABELS[value]}${queue ? ` (${queue.counts[value]})` : ''}` })),
          ]}
        />
        <Input.Search
          allowClear
          placeholder="Reference"
          className="max-w-xs"
          onSearch={(value) => {
            setSearch(value.trim());
            setPage(1);
          }}
        />
      </div>
      <Table<WorkItemDto>
        rowKey="id"
        size="small"
        columns={columns}
        dataSource={data?.items ?? []}
        loading={isPending}
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (total) => `${total} items` }}
      />
      {queue && <AddItemsModal queue={queue} open={adding} onClose={() => setAdding(false)} />}
    </Drawer>
  );
}
