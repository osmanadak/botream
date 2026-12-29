import type { ReactNode } from 'react';
import { Button, Card, Progress, Skeleton, Tooltip } from 'antd';
import { ClusterOutlined, DatabaseOutlined, DesktopOutlined, ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { ComponentHealth, HealthState } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useSystemHealth } from '@/hooks/useAdmin';
import { palette } from '@/theme/themeConfig';
import { formatDuration } from '@/utils/format';
import { getLocale, t } from '@/i18n';

const STATE_VIEW: Record<HealthState, { label: string; color: string; background: string }> = {
  ok: { label: t('Healthy'), color: '#067647', background: '#ecfdf3' },
  degraded: { label: t('Degraded'), color: '#b54708', background: '#fffaeb' },
  down: { label: t('Down'), color: '#b42318', background: '#fef3f2' },
  disabled: { label: t('Disabled'), color: '#475467', background: '#f2f4f7' },
};

function StatePill({ state }: { state: HealthState }) {
  const view = STATE_VIEW[state];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5" style={{ color: view.color, background: view.background, fontSize: 12, fontWeight: 500 }}>
      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: view.color }} />
      {view.label}
    </span>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2" style={{ borderTop: `1px solid ${palette.border}` }}>
      <span style={{ color: palette.textMuted }}>{label}</span>
      <span style={{ color: palette.textStrong, textAlign: 'right' }}>{children}</span>
    </div>
  );
}

function ComponentCard({ title, icon, health, children }: { title: string; icon: ReactNode; health: ComponentHealth; children?: ReactNode }) {
  return (
    <Card styles={{ body: { padding: 20 } }}>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: palette.primarySoft, color: palette.primary }}>
            {icon}
          </span>
          <span style={{ fontWeight: 600, fontSize: 15, color: palette.textStrong }}>{title}</span>
        </div>
        <StatePill state={health.status} />
      </div>
      <Row label={t('Response time')}>{health.latencyMs === null ? '–' : `${health.latencyMs} ms`}</Row>
      {health.message && <Row label={t('Note')}>{health.message}</Row>}
      {children}
    </Card>
  );
}

export default function SystemHealthPage() {
  const { data: health, isPending, isFetching, refetch, dataUpdatedAt } = useSystemHealth();

  return (
    <div>
      <PageHeader
        title={t('System health')}
        description={t('SQL Server, the scheduler and the API server process. Refreshes every 10 seconds.')}
        actions={
          <Tooltip title={dataUpdatedAt ? t('Checked {time}', { time: new Date(dataUpdatedAt).toLocaleTimeString(getLocale()) }) : undefined}>
            <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => void refetch()}>
              {t('Check now')}
            </Button>
          </Tooltip>
        }
      />
      {isPending || !health ? (
        <Card>
          <Skeleton active />
        </Card>
      ) : (
        <>
          <Card className="mb-4" styles={{ body: { padding: '16px 20px' } }} style={{ background: STATE_VIEW[health.status].background, borderColor: 'transparent' }}>
            <div className="flex items-center gap-3">
              <span style={{ fontSize: 16, fontWeight: 650, color: STATE_VIEW[health.status].color }}>
                {health.status === 'ok' ? t('All systems are working') : health.status === 'degraded' ? t('Some parts need attention') : t('The database is unreachable')}
              </span>
            </div>
            {health.status === 'degraded' && health.scheduler.status === 'down' && (
              <div style={{ color: STATE_VIEW.degraded.color, fontSize: 13, marginTop: 2 }}>
                {t('The scheduler is not working: schedules do not fire until it recovers. Everything else works.')}
              </div>
            )}
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-4">
            <ComponentCard title="SQL Server" icon={<DatabaseOutlined />} health={health.database} />
            <ComponentCard title={t('Scheduler')} icon={<ThunderboltOutlined />} health={health.scheduler}>
              <Row label={t('Active schedules')}>{health.scheduler.activeSchedules}</Row>
            </ComponentCard>
            <Card styles={{ body: { padding: 20 } }}>
              <div className="mb-3 flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: palette.primarySoft, color: palette.primary }}>
                  <ClusterOutlined />
                </span>
                <span style={{ fontWeight: 600, fontSize: 15, color: palette.textStrong }}>{t('API server')}</span>
              </div>
              <Row label={t('Uptime')}>{formatDuration(health.process.uptimeSeconds * 1000)}</Row>
              <Row label="Node.js">{health.process.nodeVersion}</Row>
              <Row label={t('Platform')}>{health.process.platform}</Row>
              <Row label={t('Process id')}>{health.process.pid}</Row>
            </Card>
            <Card styles={{ body: { padding: 20 } }}>
              <div className="mb-3 flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg" style={{ background: palette.primarySoft, color: palette.primary }}>
                  <DesktopOutlined />
                </span>
                <span style={{ fontWeight: 600, fontSize: 15, color: palette.textStrong }}>{t('Load & connections')}</span>
              </div>
              <div className="py-2" style={{ borderTop: `1px solid ${palette.border}` }}>
                <div className="flex justify-between" style={{ color: palette.textMuted }}>
                  <span>{t('CPU (one core)')}</span>
                  <span style={{ color: palette.textStrong }}>{health.process.cpuPercent}%</span>
                </div>
                <Progress percent={Math.min(100, health.process.cpuPercent)} showInfo={false} size="small" strokeColor={palette.primary} />
              </div>
              <div className="py-2" style={{ borderTop: `1px solid ${palette.border}` }}>
                <div className="flex justify-between" style={{ color: palette.textMuted }}>
                  <span>{t('Heap')}</span>
                  <span style={{ color: palette.textStrong }}>
                    {formatBytes(health.process.memory.heapUsedBytes)} / {formatBytes(health.process.memory.heapTotalBytes)}
                  </span>
                </div>
                <Progress
                  percent={Math.round((health.process.memory.heapUsedBytes / health.process.memory.heapTotalBytes) * 100)}
                  showInfo={false}
                  size="small"
                  strokeColor={palette.primary}
                />
              </div>
              <Row label={t('Memory (RSS)')}>{formatBytes(health.process.memory.rssBytes)}</Row>
              <Row label={t('Event loop delay')}>{health.process.eventLoopDelayMs} ms</Row>
              <Row label={t('Agents connected')}>{health.realtime.connectedAgents}</Row>
              <Row label={t('Browsers watching')}>{health.realtime.monitorClients}</Row>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
