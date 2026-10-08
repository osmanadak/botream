import { Column } from '@ant-design/plots';
import { t } from '@/i18n';

export const RUN_STATUS_COLORS = { Completed: '#16a34a', Failed: '#dc2626', Stopped: '#f59e0b' };

const RUN_STATUS_LABELS: Record<keyof typeof RUN_STATUS_COLORS, string> = { Completed: t('Completed'), Failed: t('Failed'), Stopped: t('Stopped') };

export interface RunsChartPoint {
  date: string;
  status: keyof typeof RUN_STATUS_COLORS;
  runs: number;
}

/**
 * Stacked runs-per-day columns. Loaded on demand: `@ant-design/plots` (the chart part of
 * `@ant-design/charts`, without its graph library) is the largest dependency of the dashboard.
 */
export default function RunsChart({ data }: { data: RunsChartPoint[] }) {
  return (
    <Column
      data={data.map((point) => ({ ...point, status: RUN_STATUS_LABELS[point.status] }))}
      xField="date"
      yField="runs"
      colorField="status"
      stack
      height={280}
      scale={{ color: { domain: Object.values(RUN_STATUS_LABELS), range: Object.values(RUN_STATUS_COLORS) } }}
      axis={{ x: { title: false }, y: { title: false, gridLineDash: [3, 3] } }}
      style={{ maxWidth: 28, radiusTopLeft: 3, radiusTopRight: 3 }}
      legend={{ color: { position: 'top', layout: { justifyContent: 'flex-end' } } }}
    />
  );
}
