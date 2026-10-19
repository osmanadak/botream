import { Column } from '@ant-design/plots';
import { palette } from '@/theme/themeConfig';
import { getLocale, t } from '@/i18n';

export interface SavingsChartPoint {
  /** Day or month as shown on the axis. */
  label: string;
  series: 'takenOver' | 'robot';
  hours: number;
}

const SERIES_LABELS: Record<SavingsChartPoint['series'], string> = { takenOver: t('Human work taken over'), robot: t('Robot time') };

/**
 * Hours of human work the robots took over against the hours they ran, per day or month. Loaded
 * on demand: `@ant-design/plots` is a large dependency (see the dashboard's RunsChart).
 */
export default function SavingsChart({ data }: { data: SavingsChartPoint[] }) {
  return (
    <Column
      data={data.map((point) => ({ ...point, series: SERIES_LABELS[point.series] }))}
      xField="label"
      yField="hours"
      colorField="series"
      group
      height={260}
      scale={{ color: { domain: Object.values(SERIES_LABELS), range: [palette.success, palette.primary] } }}
      axis={{ x: { title: false }, y: { title: t('hours'), gridLineDash: [3, 3] } }}
      style={{ maxWidth: 22, radiusTopLeft: 3, radiusTopRight: 3 }}
      legend={{ color: { position: 'top', layout: { justifyContent: 'flex-end' } } }}
      tooltip={{ items: [{ channel: 'y', valueFormatter: (value: number) => t('{hours} h', { hours: value.toLocaleString(getLocale(),{ maximumFractionDigits: 1 }) }) }] }}
    />
  );
}
