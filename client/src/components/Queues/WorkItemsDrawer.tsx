import { useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Drawer, Input, Modal, Segmented, Space, Table, Tag, Tooltip, Typography, type TableProps } from 'antd';
import { DeleteOutlined, PlusOutlined, RedoOutlined } from '@ant-design/icons';
import { WORK_ITEM_STATUSES, type AddWorkItem, type WorkItemDto, type WorkItemSlaState, type WorkItemStatus, type WorkQueueDto } from '@botream/shared';
import { useQueueMutations, useWorkItems } from '@/hooks/useQueues';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';
import { t } from '@/i18n';

const STATUS_COLORS: Record<WorkItemStatus, string> = { New: 'blue', InProgress: 'processing', Completed: 'success', Failed: 'error' };
const STATUS_LABELS: Record<WorkItemStatus, string> = { New: t('New'), InProgress: t('In progress'), Completed: t('Completed'), Failed: t('Failed') };

function preview(value: unknown): string {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 120)}…` : text;
}

/** Items typed as JSON: one object (`{"no": "A-1"}`), a list of them, or items with data/reference/priority/dueAt. */
function parseItems(text: string): AddWorkItem[] {
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.map((entry) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry) && 'data' in entry) {
      const { data, reference, priority, dueAt } = entry as { data: unknown; reference?: unknown; priority?: unknown; dueAt?: unknown };
      // A deadline as typed (2026-11-10T17:00) is local time; the API wants it with its offset.
      const due = typeof dueAt === 'string' ? new Date(dueAt) : null;
      return {
        data,
        ...(typeof reference === 'string' ? { reference } : {}),
        ...(typeof priority === 'number' ? { priority } : {}),
        ...(due && !Number.isNaN(due.getTime()) ? { dueAt: due.toISOString() } : {}),
      };
    }
    return { data: entry };
  });
}

const SLA_TAGS: Record<WorkItemSlaState, { color: string; label: string; hint: string }> = {
  overdue: { color: 'error', label: t('Overdue'), hint: t('Not done and past its deadline') },
  met: { color: 'success', label: t('In time'), hint: t('Completed by its deadline') },
  missed: { color: 'warning', label: t('Late'), hint: t('Completed after its deadline, or failed') },
};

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
      setError(t('This is not valid JSON'));
      return;
    }
    try {
      const results = await addItems.mutateAsync({ id: queue.id, items });
      const added = results.filter((result) => result.added).length;
      message.success(
        added < results.length
          ? t('{added} added, {skipped} already in the queue (same reference)', { added, skipped: results.length - added })
          : added === 1
            ? t('1 item added')
            : t('{count} items added', { count: added }),
      );
      setText('');
      setError(null);
      onClose();
    } catch (caught) {
      message.error(getErrorMessage(caught));
    }
  };

  return (
    <Modal open={open} title={t('Add items to {queue}', { queue: queue.name })} okText={t('Add')} onOk={() => void submit()} onCancel={onClose} confirmLoading={addItems.isPending} width={620} destroyOnHidden>
      <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
        {t('JSON: one item, or a list. An item is the data itself')} (<code>{'{"invoiceNo": "A-17", "total": 120}'}</code>) {t('or')}{' '}
        <code>{'{"data": {...}, "reference": "A-17", "priority": 5, "dueAt": "2026-11-10T17:00"}'}</code>. {t('Tasks read it as')} <code>$item.Data.invoiceNo$</code>.{' '}
        {queue.slaMinutes !== null && t("Items without dueAt get the queue's deadline.")}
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
      message.success(t('The item is back in the queue'));
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmRemove = (item: WorkItemDto) =>
    modal.confirm({
      title: t('Delete this item?'),
      content: item.reference ? t('Item {reference} is removed from the queue.', { reference: item.reference }) : t('The item is removed from the queue.'),
      okText: t('Delete'),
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
      title: t('Item'),
      key: 'item',
      width: 220,
      render: (_, item) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{item.reference ?? `#${item.id}`}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>
            {item.createdBy
              ? t('Added {time} by {user}', { time: formatDateTime(item.createdAt), user: item.createdBy })
              : t('Added {time}', { time: formatDateTime(item.createdAt) })}
          </div>
        </div>
      ),
    },
    {
      title: t('Status'),
      key: 'status',
      width: 150,
      render: (_, item) => (
        <div>
          <Tag color={STATUS_COLORS[item.status]} style={{ marginInlineEnd: 0 }}>
            {STATUS_LABELS[item.status]}
          </Tag>
          {item.attempt > 1 && <div style={{ color: palette.textMuted, fontSize: 12, marginTop: 2 }}>{t('Attempt {number}', { number: item.attempt })}</div>}
          {item.priority !== 0 && <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Priority {number}', { number: item.priority })}</div>}
        </div>
      ),
    },
    {
      title: t('Deadline'),
      key: 'due',
      width: 170,
      render: (_, item) =>
        item.dueAt ? (
          <div>
            <div style={{ fontSize: 12.5, color: item.sla === 'overdue' ? palette.danger : palette.text }}>{formatDateTime(item.dueAt)}</div>
            {item.sla && (
              <Tooltip title={SLA_TAGS[item.sla].hint}>
                <Tag color={SLA_TAGS[item.sla].color} style={{ marginTop: 2, marginInlineEnd: 0 }}>
                  {SLA_TAGS[item.sla].label}
                </Tag>
              </Tooltip>
            )}
          </div>
        ) : (
          <span style={{ color: palette.textSubtle }}>–</span>
        ),
    },
    {
      title: t('Data'),
      key: 'data',
      render: (_, item) => (
        <Tooltip title={<pre style={{ margin: 0, maxHeight: 320, overflow: 'auto', fontSize: 12 }}>{JSON.stringify(item.data, null, 2)}</pre>} overlayStyle={{ maxWidth: 520 }}>
          <code style={{ fontSize: 12, color: palette.text, wordBreak: 'break-all' }}>{preview(item.data)}</code>
        </Tooltip>
      ),
    },
    {
      title: t('Outcome'),
      key: 'outcome',
      width: 260,
      render: (_, item) =>
        item.errorMessage ? (
          <span style={{ color: palette.danger, fontSize: 12.5 }}>{item.errorMessage}</span>
        ) : item.result !== null && item.result !== undefined ? (
          <code style={{ fontSize: 12, color: palette.textMuted }}>{preview(item.result)}</code>
        ) : item.executionId ? (
          <Link to={`/executions/${item.executionId}`} style={{ fontSize: 12.5 }}>
            {t('Execution #{id}', { id: item.executionId })}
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
                  <Tooltip title={t('Back to the queue')}>
                    <Button type="text" size="small" icon={<RedoOutlined />} onClick={() => void retry(item)} aria-label={t('Retry')} />
                  </Tooltip>
                )}
                {item.status !== 'InProgress' && (
                  <Tooltip title={t('Delete')}>
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => confirmRemove(item)} aria-label={t('Delete')} />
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
      title={queue ? t('{queue} · items', { queue: queue.name }) : ''}
      extra={
        canManage && queue ? (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
            {t('Add items')}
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
            { value: 'all', label: t('All') },
            ...WORK_ITEM_STATUSES.map((value) => ({ value, label: `${STATUS_LABELS[value]}${queue ? ` (${queue.counts[value]})` : ''}` })),
          ]}
        />
        <Input.Search
          allowClear
          placeholder={t('Reference')}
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
        pagination={{ current: page, pageSize: 50, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (total) => (total === 1 ? t('1 item') : t('{count} items', { count: total })) }}
      />
      {queue && <AddItemsModal queue={queue} open={adding} onClose={() => setAdding(false)} />}
    </Drawer>
  );
}
