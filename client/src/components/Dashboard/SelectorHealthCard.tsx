import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Card, Empty, Skeleton, Tooltip } from 'antd';
import { useSelectorHealthSummary } from '@/hooks/useSelectorHealth';
import { palette } from '@/theme/themeConfig';
import { t } from '@/i18n';

function Figure({ label, value, hint, tone }: { label: string; value: number; hint: ReactNode; tone: string }) {
  return (
    <Tooltip title={hint}>
      <div className="flex flex-col gap-0.5 rounded-lg px-3 py-2.5" style={{ border: `1px solid ${palette.border}` }}>
        <span style={{ color: palette.textMuted, fontSize: 12.5 }}>{label}</span>
        <span style={{ fontSize: 22, fontWeight: 650, color: value > 0 ? tone : palette.textSubtle }}>{value}</span>
      </div>
    </Tooltip>
  );
}

/**
 * Selector health on the dashboard: steps self-healing and fallbacks rescued, the runs they
 * saved, and the selectors that drift or broke, from the element commands of recent runs.
 */
export function SelectorHealthCard({ days, showReport }: { days: number; showReport: boolean }) {
  const { data: summary, isPending } = useSelectorHealthSummary(days);
  return (
    <Card
      title={t('Selector health')}
      className="xl:col-span-3"
      extra={showReport ? <Link to="/selector-health">{t('View report')}</Link> : <span style={{ color: palette.textSubtle, fontSize: 12 }}>{t('{count} days', { count: days })}</span>}
    >
      {isPending || !summary ? (
        <Skeleton active paragraph={{ rows: 1 }} />
      ) : summary.checked === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No captured elements were used in the last {count} days', { count: days })} />
      ) : (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Figure label={t('Steps healed')} value={summary.healedSteps} tone="#c4320a" hint={t('Element steps where self-healing used a similar element')} />
          <Figure label={t('Saved by fallbacks')} value={summary.fallbackSteps} tone="#b54708" hint={t('Element steps a fallback locator found')} />
          <Figure label={t('Failures prevented')} value={summary.preventedFailures} tone={palette.success} hint={t('Runs that completed only because an element was healed or found by a fallback')} />
          <Figure label={t('Drifting')} value={summary.statuses.Drifting} tone="#1570ef" hint={t('Selectors whose element changed since the capture: re-capture them before they break')} />
          <Figure label={t('Broken')} value={summary.statuses.Broken} tone={palette.danger} hint={t('Selectors whose element was not found in their latest run')} />
          <Figure label={t('Healthy')} value={summary.statuses.Healthy} tone={palette.success} hint={t('Of {count} element commands that ran', { count: summary.checked })} />
        </div>
      )}
    </Card>
  );
}
