import { useState } from 'react';
import { App, Button, Card, Empty, Space, Table, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, EditOutlined, OrderedListOutlined, PlusOutlined, UnorderedListOutlined } from '@ant-design/icons';
import type { WorkQueueDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { QueueFormModal } from '@/components/Queues/QueueFormModal';
import { WorkItemsDrawer } from '@/components/Queues/WorkItemsDrawer';
import { useQueueMutations, useQueues } from '@/hooks/useQueues';
import { t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

export default function QueuesPage() {
  const { message, modal } = App.useApp();
  const canManage = useAuthStore((state) => state.hasRole('Admin', 'Developer'));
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
