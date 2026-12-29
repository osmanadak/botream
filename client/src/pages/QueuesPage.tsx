import { useState } from 'react';
import { App, Button, Card, Empty, Space, Table, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, OrderedListOutlined, PlusOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { QUEUE_SLA_DAYS, type WorkQueueDto } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { QueueFormModal } from '@/components/Queues/QueueFormModal';
import { WorkItemsDrawer } from '@/components/Queues/WorkItemsDrawer';
import { useQueueMutations, useQueues } from '@/hooks/useQueues';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

/** A queue's SLA in the largest whole unit: "4 h", "2 d", "90 min". */
export function slaDuration(minutes: number): string {
  if (minutes % 1440 === 0) return t('{count} d', { count: minutes / 1440 });
  if (minutes % 60 === 0) return t('{count} h', { count: minutes / 60 });
  return t('{count} min', { count: minutes });
}

export default function QueuesPage() {
  const { message, modal } = App.useApp();
  const canManage = useAuthStore((state) => state.can('queues.manage'));
  const { data: queues, isPending } = useQueues();
  const { remove } = useQueueMutations();
  const [form, setForm] = useState<{ open: boolean; queue: WorkQueueDto | null }>({ open: false, queue: null });
  const [openQueueId, setOpenQueueId] = useState<number | null>(null);
  // The drawer follows the live counts of the queue it shows.
  const openQueue = queues?.find((queue) => queue.id === openQueueId) ?? null;

  const confirmDelete = (queue: WorkQueueDto) =>
    modal.confirm({
      title: t('Delete {name}?', { name: queue.name }),
      content: t('Every item in the queue is deleted with it. Tasks that use the queue will fail until it exists again.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(queue.id);
          message.success(t('{name} deleted', { name: queue.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<WorkQueueDto>['columns'] = [
    {
      title: t('Queue'),
      key: 'name',
      render: (_, queue) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{queue.name}</div>
          {queue.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{queue.description}</div>}
        </div>
      ),
    },
    {
      title: t('Items'),
      key: 'counts',
      render: (_, queue) => (
        <Space size={4} wrap>
          <Tag color="blue">{t('{count} new', { count: queue.counts.New })}</Tag>
          {queue.counts.InProgress > 0 && <Tag color="processing">{t('{count} in progress', { count: queue.counts.InProgress })}</Tag>}
          <Tag color="success">{t('{count} completed', { count: queue.counts.Completed })}</Tag>
          <Tag color={queue.counts.Failed > 0 ? 'error' : undefined}>{t('{count} failed', { count: queue.counts.Failed })}</Tag>
        </Space>
      ),
    },
    {
      title: t('Deadlines'),
      key: 'sla',
      width: 210,
      render: (_, queue) => {
        const ended = queue.sla.met + queue.sla.missed;
        if (queue.slaMinutes === null && ended === 0 && queue.overdue === 0) return <span style={{ color: palette.textSubtle }}>–</span>;
        return (
          <div className="flex flex-col gap-1">
            <Space size={4} wrap>
              {queue.overdue > 0 && (
                <Tooltip title={t('Waiting or in progress past their deadline')}>
                  <Tag color="error">{t('{count} overdue', { count: queue.overdue })}</Tag>
                </Tooltip>
              )}
              {ended > 0 && (
                <Tooltip title={t('Items with a deadline that ended in the last {days} days: {met} done in time, {missed} late or failed', { days: QUEUE_SLA_DAYS, met: queue.sla.met, missed: queue.sla.missed })}>
                  <Tag color={queue.sla.missed === 0 ? 'success' : queue.sla.met / ended >= 0.9 ? 'warning' : 'error'}>
                    {t('{percent}% on time', { percent: Math.round((queue.sla.met / ended) * 100) })}
                  </Tag>
                </Tooltip>
              )}
            </Space>
            {queue.slaMinutes !== null && <span style={{ color: palette.textMuted, fontSize: 12 }}>{t('SLA {duration}', { duration: slaDuration(queue.slaMinutes) })}</span>}
          </div>
        );
      },
    },
    { title: t('Retries'), dataIndex: 'maxRetries', width: 90 },
    {
      title: t('Changed'),
      key: 'updated',
      width: 150,
      render: (_, queue) => <span style={{ color: palette.textMuted }}>{formatRelativeTime(queue.updatedAt)}</span>,
    },
    {
      title: '',
      key: 'actions',
      width: 150,
      render: (_, queue) => (
        <Space size={0}>
          <Tooltip title={t('Items')}>
            <Button type="text" icon={<UnorderedListOutlined />} onClick={() => setOpenQueueId(queue.id)} aria-label={t('Items')} />
          </Tooltip>
          {canManage && (
            <>
              <Tooltip title={t('Edit')}>
                <Button type="text" icon={<EditOutlined />} onClick={() => setForm({ open: true, queue })} aria-label={t('Edit')} />
              </Tooltip>
              <Tooltip title={t('Delete')}>
                <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmDelete(queue)} aria-label={t('Delete')} />
              </Tooltip>
            </>
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Queues')}
        description={t('Work items (invoices, orders…) that one task adds and others process one at a time, with retries. Tasks use queue --action:next or loop --type:queue.')}
        actions={
          canManage ? (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, queue: null })}>
              {t('New queue')}
            </Button>
          ) : null
        }
      />
      <Card styles={{ body: { padding: 0 } }}>
        <Table<WorkQueueDto>
          rowKey="id"
          columns={columns}
          dataSource={queues ?? []}
          loading={isPending}
          pagination={false}
          onRow={(queue) => ({ onDoubleClick: () => setOpenQueueId(queue.id) })}
          locale={{
            emptyText: (
              <Empty
                image={<OrderedListOutlined style={{ fontSize: 44, color: palette.textSubtle }} />}
                description={t('No queues yet. Create one, then add items from a task (queue --action:add) or here.')}
              />
            ),
          }}
        />
      </Card>
      <QueueFormModal open={form.open} queue={form.queue} onClose={() => setForm({ open: false, queue: null })} />
      <WorkItemsDrawer queue={openQueue} canManage={canManage} onClose={() => setOpenQueueId(null)} />
    </div>
  );
}
