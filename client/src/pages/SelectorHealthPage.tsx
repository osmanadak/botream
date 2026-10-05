import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Card, Empty, Segmented, Select, Table, Tooltip, type TableProps } from 'antd';
import { isCommandName, SELECTOR_STATUSES, type SelectorHealthItem, type SelectorStatus } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { SelectorStatusTag, similarity } from '@/components/SelectorHealth/selectorStatus';
import { useSelectorHealthReport } from '@/hooks/useSelectorHealth';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatRelativeTime } from '@/utils/format';

/**
 * Every element command that ran recently, with how its element was found in the latest run and
 * how much the element still looks like the captured one: selectors that drift show up here
 * before they break. Measured during the normal runs; nothing extra is run.
 */
export default function SelectorHealthPage() {
  const navigate = useNavigate();
  const [days, setDays] = useState(7);
  const [statuses, setStatuses] = useState<SelectorStatus[]>([]);
  const { data: report, isPending, error } = useSelectorHealthReport(days);

  const items = useMemo(() => (report?.items ?? []).filter((item) => statuses.length === 0 || statuses.includes(item.status)), [report, statuses]);

  const columns: TableProps<SelectorHealthItem>['columns'] = [
    { title: 'Status', dataIndex: 'status', width: 110, render: (status: SelectorStatus) => <SelectorStatusTag status={status} /> },
    {
      title: 'Task',
      key: 'task',
      width: 220,
      ellipsis: true,
      render: (_, item) =>
        item.taskId === null ? (
          <span style={{ color: palette.textSubtle }}>Not in any task now</span>
        ) : (
          <span style={{ fontWeight: 550, color: palette.textStrong }}>{item.taskName}</span>
        ),
    },
    { title: 'Line', dataIndex: 'line', width: 70, render: (line: number | null) => line ?? '–' },
    {
      title: 'Command',
      key: 'command',
      ellipsis: true,
      render: (_, item) => (
        <span className="inline-flex min-w-0 items-center gap-2">
          {item.commandType && <span style={{ fontWeight: 550 }}>{isCommandName(item.commandType) ? commandLabel(item.commandType) : item.commandType}</span>}
          <span className="truncate" style={{ color: palette.textMuted, fontFamily: "'Cascadia Code', Consolas, monospace", fontSize: 12 }}>
            {item.summary ?? item.commandId}
          </span>
        </span>
      ),
    },
    {
      title: (
        <Tooltip title="How much the element in the latest run looked like the captured one (lowest of the period below). Visible text and values are not compared.">
          Similarity
        </Tooltip>
      ),
      key: 'score',
      width: 120,
      render: (_, item) => (
        <div className="flex flex-col leading-tight">
          <span style={{ fontWeight: 600 }}>{similarity(item.lastScore)}</span>
          {item.minScore !== null && item.minScore !== item.lastScore && <span style={{ color: palette.textSubtle, fontSize: 12 }}>lowest {similarity(item.minScore)}</span>}
        </div>
      ),
    },
    { title: 'Runs', dataIndex: 'runs', width: 70 },
    {
      title: 'Last run',
      key: 'last',
      width: 130,
      render: (_, item) => (
        <Link to={`/executions/${item.lastExecutionId}`} onClick={(event) => event.stopPropagation()}>
          {formatRelativeTime(item.lastAt)}
        </Link>
      ),
    },
  ];

  const summary = report?.summary;
  return (
    <div>
      <PageHeader
        title="Selector health"
        description="How the element commands of recent runs found their elements. Drifting selectors still work but their element changed: re-capture them before they break."
        actions={
          <Segmented<number>
            value={days}
            onChange={setDays}
            options={[
              { value: 1, label: '24 hours' },
              { value: 7, label: '7 days' },
              { value: 30, label: '30 days' },
            ]}
          />
        }
      />
      {error && <Alert type="error" showIcon className="mb-4" message={getErrorMessage(error)} />}
      {summary && summary.checked > 0 && (
        <div className="mb-4 flex flex-wrap gap-2" style={{ color: palette.textMuted, fontSize: 13 }}>
          <span>
            {summary.checked} element commands ran · {summary.healedSteps} steps healed · {summary.fallbackSteps} found by fallbacks ·{' '}
            <b style={{ color: palette.success }}>{summary.preventedFailures} failures prevented</b>
          </span>
        </div>
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <div className="flex items-center gap-2 px-4 py-3" style={{ borderBottom: `1px solid ${palette.border}` }}>
          <Select<SelectorStatus[]>
            mode="multiple"
            allowClear
            placeholder="All statuses"
            style={{ minWidth: 260 }}
            value={statuses}
            onChange={setStatuses}
            options={SELECTOR_STATUSES.map((status) => ({ value: status, label: `${status} (${summary?.statuses[status] ?? 0})` }))}
          />
          <span style={{ color: palette.textSubtle, fontSize: 12.5 }}>Click a row to open the command in the editor.</span>
        </div>
        <Table<SelectorHealthItem>
          rowKey="commandId"
          size="middle"
          loading={isPending}
          columns={columns}
          dataSource={items}
          pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }}
          onRow={(item) => ({
            onClick: () => item.taskId !== null && navigate(`/tasks/${item.taskId}?command=${encodeURIComponent(item.commandId)}`),
            style: { cursor: item.taskId !== null ? 'pointer' : undefined },
          })}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="No element commands with captured properties ran in this period. Commands captured with the Capture button or the recorder are measured."
              />
            ),
          }}
        />
      </Card>
    </div>
  );
}
