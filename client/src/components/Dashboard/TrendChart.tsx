import { DualAxes } from '@ant-design/plots';
import { t } from '@/i18n';

export interface TrendPoint {
  date: string;
  /** Share of completed runs among the finished runs of the day, 0–100; null without runs. */
  successRate: number | null;
  /** Average duration of the day's completed runs, in seconds; null without any. */
  averageSeconds: number | null;
}

/**
 * Success rate (%) and average duration (s) per day on two axes: a rising duration or a
 * falling rate shows a process degrading before it fails outright. Loaded on demand like RunsChart.
 */
export default function TrendChart({ data }: { data: TrendPoint[] }) {
  return (
    <DualAxes
      data={data}
      xField="date"
      height={280}
      legend={{ color: { position: 'top', layout: { justifyContent: 'flex-end' } } }}
      axis={{ x: { title: false } }}
      children={[
        {
          type: 'line',
          yField: 'successRate',
          colorField: () => t('Success rate (%)'),
          shapeField: 'smooth',
          style: { lineWidth: 2 },
          scale: { y: { domain: [0, 100] }, color: { range: ['#16a34a', '#33587c'] } },
          axis: { y: { title: '%', gridLineDash: [3, 3] } },
          tooltip: { items: [{ channel: 'y', name: t('Success rate'), valueFormatter: (value: number | null) => (value === null ? '–' : `${value}%`) }] },
        },
        {
          type: 'line',
          yField: 'averageSeconds',
          colorField: () => t('Average duration (s)'),
          shapeField: 'smooth',
          style: { lineWidth: 2, lineDash: [4, 4] },
          scale: { color: { range: ['#33587c'] } },
          axis: { y: { position: 'right', title: t('s') } },
          tooltip: { items: [{ channel: 'y', name: t('Average duration'), valueFormatter: (value: number | null) => (value === null ? '–' : t('{seconds} s', { seconds: value })) }] },
        },
      ]}
    />
  );
}
