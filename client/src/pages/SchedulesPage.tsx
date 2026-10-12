import { useState } from 'react';
import { Alert, App, Button, Card, Dropdown, Empty, Switch, Table, Tag, Tooltip, type TableProps } from 'antd';
import { CaretRightFilled, ClockCircleOutlined, DeleteOutlined, EditOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import type { ScheduleDto } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { RunsBlockedAlert } from '@/components/License/RunsBlockedAlert';
import { ScheduleFormModal } from '@/components/Schedules/ScheduleFormModal';
import { useScheduleMutations, useSchedulerStatus, useSchedules } from '@/hooks/useSchedules';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';
import { describeSchedule } from '@/utils/schedule';

const LAST_STATUS: Record<NonNullable<ScheduleDto['lastStatus']>, { color: string; label: string }> = {
  Started: { color: 'success', label: t('Started') },
  Skipped: { color: 'warning', label: t('Skipped') },
  Failed: { color: 'error', label: t('Failed') },
  Waiting: { color: 'processing', label: t('Waiting for an agent') },
};

/** "in 5 minutes" / "5 minutes ago" for future and past times. */
function relative(iso: string): string {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return formatRelativeTime(iso);
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return t('in less than a minute');
  if (minutes < 60) return t('in {count} min', { count: minutes });
  const hours = Math.round(minutes / 60);
  return hours < 48 ? t('in {count} h', { count: hours }) : t('in {count} days', { count: Math.round(hours / 24) });
}

export default function SchedulesPage() {
  const { message, modal } = App.useApp();
  const { data: schedules, isPending } = useSchedules();
  const { data: status } = useSchedulerStatus();
  const { update, remove, runNow } = useScheduleMutations();
  const [form, setForm] = useState<{ open: boolean; schedule: ScheduleDto | null }>({ open: false, schedule: null });

  const toggle = async (schedule: ScheduleDto, isActive: boolean) => {
    try {
      await update.mutateAsync({ id: schedule.id, request: { isActive } });
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const run = async (schedule: ScheduleDto) => {
    try {
      await runNow.mutateAsync(schedule.id);
      message.info(t('{name} was triggered', { name: schedule.name }));
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmDelete = (schedule: ScheduleDto) =>
    modal.confirm({
      title: t('Delete {name}?', { name: schedule.name }),
      content: t('The task stays; only this schedule is removed. Past runs keep their history.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(schedule.id);
          message.success(t('{name} deleted', { name: schedule.name }));
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<ScheduleDto>['columns'] = [
    {
      title: t('Schedule'),
      key: 'name',
      render: (_, schedule) => (
        <div className="min-w-0">
          <div style={{ fontWeight: 550, color: palette.textStrong }}>{schedule.name}</div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('Runs {task}', { task: schedule.taskName })}</div>
        </div>
      ),
    },
    {
      title: t('When'),
      key: 'cron',
      render: (_, schedule) => (
        <div>
          <div style={{ color: palette.text }}>{describeSchedule(schedule.cronExpression)}</div>
          <code style={{ color: palette.textSubtle, fontSize: 12 }}>{schedule.cronExpression}</code>
        </div>
      ),
    },
    {
      title: t('Agent'),
      key: 'agent',
      render: (_, schedule) =>
        schedule.agentName ?? (schedule.agentGroupName ? t('{name} (group)', { name: schedule.agentGroupName }) : <span style={{ color: palette.textMuted }}>{t('Any available')}</span>),
    },
    {
      title: t('Next run'),
      key: 'next',
      render: (_, schedule) =>
        schedule.nextRunAt ? (
          <Tooltip title={formatDateTime(schedule.nextRunAt)}>{relative(schedule.nextRunAt)}</Tooltip>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Paused')}</span>
        ),
    },
    {
      title: t('Last run'),
      key: 'last',
      render: (_, schedule) =>
        schedule.lastRunAt && schedule.lastStatus ? (
          <Tooltip title={schedule.lastMessage}>
            <span className="inline-flex items-center gap-2">
              <Tag color={LAST_STATUS[schedule.lastStatus].color} bordered={false} style={{ marginInlineEnd: 0 }}>
                {LAST_STATUS[schedule.lastStatus].label}
              </Tag>
              <span style={{ color: palette.textMuted, fontSize: 12 }}>
                {schedule.lastStatus === 'Waiting' && schedule.waitingSince ? t('since {time}', { time: formatRelativeTime(schedule.waitingSince) }) : formatRelativeTime(schedule.lastRunAt)}
              </span>
            </span>
          </Tooltip>
        ) : (
          <span style={{ color: palette.textSubtle }}>{t('Never')}</span>
        ),
    },
    {
      title: t('Active'),
      key: 'active',
      width: 80,
      render: (_, schedule) => <Switch size="small" checked={schedule.isActive} onChange={(checked) => void toggle(schedule, checked)} />,
    },
    {
      key: 'actions',
      width: 110,
      align: 'right',
      render: (_, schedule) => (
        <div className="flex justify-end gap-1">
          <Tooltip title={t('Run now')}>
            <Button type="text" icon={<CaretRightFilled />} onClick={() => void run(schedule)} />
          </Tooltip>
          <Dropdown
            trigger={['click']}
            menu={{
              items: [
                { key: 'edit', icon: <EditOutlined />, label: t('Edit'), onClick: () => setForm({ open: true, schedule }) },
                { key: 'delete', icon: <DeleteOutlined />, label: t('Delete'), danger: true, onClick: () => confirmDelete(schedule) },
              ],
            }}
          >
            <Button type="text" icon={<MoreOutlined />} />
          </Dropdown>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title={t('Schedules')}
        description={t("Run tasks automatically at set times. Times use the server's time zone.")}
        actions={
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, schedule: null })}>
            {t('New schedule')}
          </Button>
        }
      />
      <RunsBlockedAlert className="mb-4" />
      {status && !status.schedulerAvailable && (
        <Alert
          type="warning"
          showIcon
          className="mb-4"
          message={t('The scheduler is not working')}
          description={t('Schedules are saved but do not run right now, usually because the server cannot reach its database. They resume automatically; see Administration → System health for details.')}
        />
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Table<ScheduleDto>
          rowKey="id"
          columns={columns}
          dataSource={schedules ?? []}
          loading={isPending}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={<ClockCircleOutlined style={{ fontSize: 44, color: palette.textSubtle }} />}
                description={t('No schedules yet. Create one to run a task automatically.')}
              />
            ),
          }}
        />
      </Card>
      <ScheduleFormModal open={form.open} schedule={form.schedule} onClose={() => setForm({ open: false, schedule: null })} />
    </div>
  );
}
