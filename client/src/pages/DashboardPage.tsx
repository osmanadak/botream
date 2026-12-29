import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Card, Empty, Segmented, Skeleton, Table, Tooltip, type TableProps } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DashboardOutlined,
  DesktopOutlined,
  FieldTimeOutlined,
  PlayCircleOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type { AgentDto, ExecutionDto } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import type { RunsChartPoint } from '@/components/Dashboard/RunsChart';
import { SelectorHealthCard } from '@/components/Dashboard/SelectorHealthCard';
import type { TrendPoint } from '@/components/Dashboard/TrendChart';
import { ExecutionStatusTag } from '@/components/Executions/ExecutionStatusTag';
import { useAgents, useDashboardStats, useExecutionList, useLiveExecutionUpdates } from '@/hooks/useExecutions';
import { getLocale, t } from '@/i18n';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { formatDuration, formatRelativeTime } from '@/utils/format';

function StatCard({ label, icon, value, hint, tone = palette.primary }: { label: string; icon: ReactNode; value: ReactNode; hint?: ReactNode; tone?: string }) {
  return (
    <Card styles={{ body: { padding: 18 } }}>
      <div className="flex items-start justify-between">
        <span style={{ color: palette.textMuted, fontSize: 13, fontWeight: 500 }}>{label}</span>
        <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: `${tone}1f`, color: tone, fontSize: 16 }}>
          {icon}
        </span>
      </div>
      <div style={{ marginTop: 6, fontSize: 24, fontWeight: 650, color: palette.textStrong }}>{value}</div>
      {hint && <div style={{ marginTop: 2, color: palette.textSubtle, fontSize: 12.5 }}>{hint}</div>}
    </Card>
  );
}

const AGENT_DOT: Record<AgentDto['status'], string> = { Online: palette.success, Busy: palette.warning, Offline: '#d0d5dd', Error: palette.danger };

/** Ticks every second so "running for" stays current. */
function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function AgentCards({ agents }: { agents: AgentDto[] }) {
  const now = useNow();
  if (agents.length === 0) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No agents registered yet')} />;
  return (
    <div className="flex flex-col gap-2">
      {agents.map((agent) => (
        <div key={agent.id} className="flex items-center gap-3 rounded-lg px-3 py-2.5" style={{ border: `1px solid ${palette.border}` }}>
          <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: AGENT_DOT[agent.status] }} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate" style={{ fontWeight: 550, color: palette.textStrong }}>{agent.name}</span>
              <span style={{ color: palette.textSubtle, fontSize: 12 }}>{agent.machineName}</span>
            </div>
            <div className="truncate" style={{ fontSize: 12.5, color: palette.textMuted }}>
              {agent.currentExecution ? (
                <Link to={`/executions/${agent.currentExecution.id}`}>
                  {t('Running {task}', { task: agent.currentExecution.taskName })}
                  {agent.currentExecution.startedAt && ` · ${formatDuration(now - new Date(agent.currentExecution.startedAt).getTime())}`}
                </Link>
              ) : agent.status === 'Offline' ? (
                agent.lastHeartbeatAt ? t('Offline · last seen {time}', { time: formatRelativeTime(agent.lastHeartbeatAt) }) : t('Offline')
              ) : (
                t('Idle, ready for tasks')
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

const RunsChart = lazy(() => import('@/components/Dashboard/RunsChart'));
const TrendChart = lazy(() => import('@/components/Dashboard/TrendChart'));

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const canMonitor = useAuthStore((state) => state.can('tasks.run', 'executions.viewAll'));
  if (!canMonitor) {
    return (
      <div>
        <PageHeader title={user ? t('Welcome, {name}', { name: user.username }) : t('Welcome')} description={t('Your account has no access to task runs yet.')} />
        <Card>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('Ask an administrator for a role that may run tasks (such as Runner) to see and start them.')} />
        </Card>
      </div>
    );
  }
  return <MonitoringDashboard />;
}

function MonitoringDashboard() {
  const navigate = useNavigate();
  const user = useAuthStore((state) => state.user);
  const isAuthor = useAuthStore((state) => state.can('tasks.edit'));
  useLiveExecutionUpdates();
  const [days, setDays] = useState(14);
  const { data: stats, isPending } = useDashboardStats(days);
  const { data: agents = [] } = useAgents();
  const { data: recent } = useExecutionList({ page: 1, pageSize: 6 });

  const chartData = useMemo(
    () =>
      (stats?.daily ?? []).flatMap((day): RunsChartPoint[] => {
        const label = new Date(`${day.date}T12:00:00`).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' });
        return [
          { date: label, status: 'Completed', runs: day.completed },
          { date: label, status: 'Failed', runs: day.failed },
          { date: label, status: 'Stopped', runs: day.cancelled },
        ];
      }),
    [stats],
  );
  const totalRuns = stats?.daily.reduce((sum, day) => sum + day.completed + day.failed + day.cancelled, 0) ?? 0;
  const trendData = useMemo(
    () =>
      (stats?.daily ?? []).map((day): TrendPoint => {
        const finished = day.completed + day.failed + day.cancelled;
        return {
          date: new Date(`${day.date}T12:00:00`).toLocaleDateString(getLocale(), { day: 'numeric', month: 'short' }),
          successRate: finished > 0 ? Math.round((day.completed / finished) * 100) : null,
          averageSeconds: day.averageDurationMs === null || day.averageDurationMs === undefined ? null : Math.round(day.averageDurationMs / 100) / 10,
        };
      }),
    [stats],
  );

  const recentColumns: TableProps<ExecutionDto>['columns'] = [
    { title: t('Task'), dataIndex: 'taskName', ellipsis: true, render: (name: string) => <span style={{ fontWeight: 550, color: palette.textStrong }}>{name}</span> },
    { title: t('Status'), dataIndex: 'status', width: 120, render: (status: ExecutionDto['status'], execution: ExecutionDto) => <ExecutionStatusTag status={status} paused={execution.paused} /> },
    { title: t('Agent'), dataIndex: 'agentName', ellipsis: true },
    {
      title: t('When'),
      key: 'when',
      width: 120,
      render: (_, execution) => <span style={{ color: palette.textMuted }}>{formatRelativeTime(execution.startedAt ?? execution.createdAt)}</span>,
    },
  ];

  return (
    <div>
      <PageHeader
        title={user ? t('Welcome back, {name}', { name: user.username }) : t('Welcome back')}
        description={t('What your robots are doing, updated live.')}
        actions={
          <Segmented<number>
            value={days}
            onChange={setDays}
            options={[
              { value: 7, label: t('{count} days', { count: 7 }) },
              { value: 14, label: t('{count} days', { count: 14 }) },
              { value: 30, label: t('{count} days', { count: 30 }) },
            ]}
          />
        }
      />

      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {isPending || !stats ? (
          Array.from({ length: 5 }, (_, index) => (
            <Card key={index}>
              <Skeleton active paragraph={{ rows: 1 }} />
            </Card>
          ))
        ) : (
          <>
            <StatCard
              label={t('Running now')}
              icon={<PlayCircleOutlined />}
              value={stats.running}
              hint={stats.pending > 0 ? t('{count} waiting for an agent', { count: stats.pending }) : t('No runs waiting')}
            />
            <StatCard
              label={t('Last 24 hours')}
              icon={<DashboardOutlined />}
              tone="#6d5bd0"
              value={stats.last24h.total}
              hint={t('{completed} completed · {failed} failed', { completed: stats.last24h.completed, failed: stats.last24h.failed })}
            />
            <StatCard
              label={t('Success rate ({days} days)', { days })}
              icon={<CheckCircleOutlined />}
              tone={palette.success}
              value={stats.successRate === null ? '–' : `${Math.round(stats.successRate * 100)}%`}
              hint={totalRuns === 1 ? t('1 finished run') : t('{count} finished runs', { count: totalRuns })}
            />
            <StatCard
              label={t('Average run time')}
              icon={<FieldTimeOutlined />}
              tone="#0891b2"
              value={stats.averageDurationMs === null ? '–' : formatDuration(stats.averageDurationMs)}
              hint={t('Of completed runs')}
            />
            <StatCard
              label={t('Agents online')}
              icon={<DesktopOutlined />}
              tone={stats.agents.online + stats.agents.busy > 0 ? palette.success : palette.textSubtle}
              value={`${stats.agents.online + stats.agents.busy} / ${stats.agents.total}`}
              hint={
                stats.schedules.nextRunAt ? (
                  <Tooltip title={new Date(stats.schedules.nextRunAt).toLocaleString(getLocale())}>
                    <ClockCircleOutlined /> {t('Next schedule {time}', { time: formatRelativeTime(stats.schedules.nextRunAt) })}
                  </Tooltip>
                ) : (
                  t('{count} busy', { count: stats.agents.busy })
                )
              }
            />
          </>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title={t('Runs per day')} className="xl:col-span-2" styles={{ body: { paddingTop: 8 } }}>
          {totalRuns === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No finished runs in the last {days} days', { days })} style={{ padding: '60px 0' }} />
          ) : (
            <Suspense fallback={<Skeleton active paragraph={{ rows: 6 }} />}>
              <RunsChart data={chartData} />
            </Suspense>
          )}
        </Card>
        <Card title={t('Agents')} extra={<span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('live')}</span>}>
          <AgentCards agents={agents} />
        </Card>

        <Card
          title={t('Trend')}
          className="xl:col-span-3"
          extra={<span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('success rate and average duration per day')}</span>}
          styles={{ body: { paddingTop: 8 } }}
        >
          {totalRuns === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No finished runs in the last {days} days', { days })} style={{ padding: '60px 0' }} />
          ) : (
            <Suspense fallback={<Skeleton active paragraph={{ rows: 6 }} />}>
              <TrendChart data={trendData} />
            </Suspense>
          )}
        </Card>

        <Card
          title={t('Recent runs')}
          className="xl:col-span-2"
          extra={<Link to="/executions">{t('View all')}</Link>}
          styles={{ body: { padding: 0 } }}
        >
          <Table<ExecutionDto>
            rowKey="id"
            size="middle"
            columns={recentColumns}
            dataSource={recent?.items ?? []}
            pagination={false}
            onRow={(execution) => ({ onClick: () => navigate(`/executions/${execution.id}`), style: { cursor: 'pointer' } })}
            locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No runs yet')} /> }}
          />
        </Card>
        <Card title={t('Most failures')} extra={<span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('{count} days', { count: days })}</span>}>
          {!stats || stats.topFailures.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No failed runs')} />
          ) : (
            <div className="flex flex-col gap-2">
              {stats.topFailures.map((entry) => (
                <Link
                  key={entry.taskId}
                  to={`/executions`}
                  className="flex items-center gap-3 rounded-lg px-3 py-2"
                  style={{ border: `1px solid ${palette.border}`, color: palette.text }}
                >
                  <WarningOutlined style={{ color: palette.danger }} />
                  <span className="min-w-0 flex-1 truncate">{entry.taskName}</span>
                  <span style={{ color: palette.danger, fontWeight: 600 }}>{entry.failures}</span>
                </Link>
              ))}
            </div>
          )}
        </Card>
        <SelectorHealthCard days={days} showReport={isAuthor} />
      </div>
    </div>
  );
}
