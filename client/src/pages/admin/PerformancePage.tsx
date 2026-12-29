import { lazy, Suspense, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Card, DatePicker, Empty, Form, Input, Modal, Segmented, Select, Skeleton, Space, Switch, Table, Tabs, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, LineChartOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import type { BusinessUnitDto, PerformanceGroup, PerformanceGrouping, PerformanceQuery, PerformanceRecordDto, PerformanceReport, PerformanceScope, PerformanceTotals, PerformanceValue } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import type { SavingsChartPoint } from '@/components/Performance/SavingsChart';
import { useBusinessUnitMutations, useBusinessUnits, usePerformanceReport } from '@/hooks/usePerformance';
import { useAgents } from '@/hooks/useExecutions';
import { useTaskList } from '@/hooks/useTasks';
import { performanceService } from '@/services/performanceService';
import { useAuthStore } from '@/store/authStore';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';
import { getLocale, t } from '@/i18n';

const SavingsChart = lazy(() => import('@/components/Performance/SavingsChart'));

/** Seconds as "3h 12m" / "45s"; the report deals in hours, not milliseconds. */
function hours(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole < 60) return t('{seconds}s', { seconds: whole });
  const h = Math.floor(whole / 3600);
  const m = Math.round((whole % 3600) / 60);
  if (h === 0) return t('{minutes}m', { minutes: m });
  return m === 0 ? t('{hours}h', { hours: h }) : t('{hours}h {minutes}m', { hours: h, minutes: m });
}

function savedPercent(totals: PerformanceTotals): number | null {
  return totals.humanSeconds > 0 ? Math.round(((totals.humanSeconds - totals.robotSeconds) / totals.humanSeconds) * 100) : null;
}

/** Full-time employees with two decimals ("1.25 FTE" is a fraction of a person's month). */
function fte(value: number): string {
  return value.toLocaleString(getLocale(), { minimumFractionDigits: value > 0 && value < 10 ? 2 : 0, maximumFractionDigits: value < 10 ? 2 : 1 });
}

/** An amount in the currency of Settings → Performance, without decimals. */
function money(amount: number, value: PerformanceValue): string {
  const text = Math.round(amount).toLocaleString(getLocale());
  return value.currency ? `${text} ${value.currency}` : text;
}

/** A day (`YYYY-MM-DD`) or month (`YYYY-MM`) of the trend as a short axis label. */
function periodLabel(period: string): string {
  const month = period.length === 7;
  const date = new Date(`${month ? `${period}-01` : period}T12:00:00`);
  return date.toLocaleDateString(getLocale(), month ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
}

function chartPoints(report: PerformanceReport): SavingsChartPoint[] {
  return report.trend.points.flatMap((point) => {
    const label = periodLabel(point.period);
    return [
      { label, series: 'takenOver' as const, hours: Math.round((point.succeededHumanSeconds / 3600) * 10) / 10 },
      { label, series: 'robot' as const, hours: Math.round((point.robotSeconds / 3600) * 10) / 10 },
    ];
  });
}

function StatCard({ label, value, hint, tone = palette.primary }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <Card styles={{ body: { padding: 18 } }}>
      <div style={{ color: palette.textMuted, fontSize: 13, fontWeight: 500 }}>{label}</div>
      <div style={{ marginTop: 6, fontSize: 24, fontWeight: 650, color: tone }}>{value}</div>
      {hint && <div style={{ marginTop: 2, color: palette.textSubtle, fontSize: 12.5 }}>{hint}</div>}
    </Card>
  );
}

const GROUP_LABELS: Record<PerformanceGrouping, string> = {
  task: t('Task'),
  businessUnit: t('Business unit'),
  agent: t('Robot'),
  day: t('Day'),
  month: t('Month'),
};

// ─── Report ────────────────────────────────────────────────────────────

function ReportTab() {
  const { message } = App.useApp();
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null]>([dayjs().subtract(29, 'day'), dayjs()]);
  const [businessUnitId, setBusinessUnitId] = useState<number | undefined>();
  const [agentId, setAgentId] = useState<number | undefined>();
  const [taskId, setTaskId] = useState<number | undefined>();
  const [scope, setScope] = useState<PerformanceScope | undefined>();
  const [groupBy, setGroupBy] = useState<PerformanceGrouping>('task');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const { data: units = [] } = useBusinessUnits(true, true);
  const { data: agents = [] } = useAgents();
  const { data: tasks = [] } = useTaskList({ workspace: 'public' });

  const query = useMemo<PerformanceQuery>(
    () => ({
      ...(range[0] ? { from: range[0].format('YYYY-MM-DD') } : {}),
      ...(range[1] ? { to: range[1].add(1, 'day').format('YYYY-MM-DD') } : {}),
      ...(businessUnitId !== undefined ? { businessUnitId } : {}),
      ...(agentId !== undefined ? { agentId } : {}),
      ...(taskId !== undefined ? { taskId } : {}),
      ...(scope ? { scope } : {}),
      groupBy,
      page,
      pageSize: 50,
    }),
    [range, businessUnitId, agentId, taskId, scope, groupBy, page],
  );
  const { data: report, isFetching } = usePerformanceReport(query);
  const canManageSettings = useAuthStore((state) => state.can)('settings.manage');
  const chartData = useMemo(() => (report ? chartPoints(report) : []), [report]);
  const withCost = (report?.value.hourlyCost ?? 0) > 0;

  const exportExcel = async () => {
    setExporting(true);
    try {
      const blob = await performanceService.exportWorkbook(query);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `botream-performance-${dayjs().format('YYYY-MM-DD')}.xlsx`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      message.error(getErrorMessage(error, t('The report could not be exported')));
    } finally {
      setExporting(false);
    }
  };

  const groupColumns: TableProps<PerformanceGroup>['columns'] = [
    { title: GROUP_LABELS[groupBy], dataIndex: 'label', render: (label: string, group) => (groupBy === 'task' && group.key ? <Link to={`/tasks/${group.key}`}>{label}</Link> : label) },
    { title: t('Records'), dataIndex: 'records', width: 90, align: 'right' },
    { title: t('Succeeded'), key: 'succeeded', width: 100, align: 'right', render: (_, group) => `${group.succeeded} (${group.records > 0 ? Math.round((group.succeeded / group.records) * 100) : 0}%)` },
    { title: t('Units'), dataIndex: 'unitCount', width: 90, align: 'right' },
    { title: t('Human time'), dataIndex: 'humanSeconds', width: 110, align: 'right', render: (value: number) => hours(value) },
    { title: t('Robot time'), dataIndex: 'robotSeconds', width: 110, align: 'right', render: (value: number) => hours(value) },
    {
      title: t('Saved'),
      key: 'saved',
      width: 150,
      align: 'right',
      render: (_, group) => {
        const saved = group.humanSeconds - group.robotSeconds;
        const percent = savedPercent(group);
        return (
          <span style={{ color: saved >= 0 ? palette.success : palette.danger, fontWeight: 550 }}>
            {saved >= 0 ? '' : '−'}
            {hours(Math.abs(saved))}
            {percent !== null && <span style={{ color: palette.textSubtle, fontWeight: 400 }}> ({percent}%)</span>}
          </span>
        );
      },
    },
    {
      title: <Tooltip title={t('Full-time employees: human hours of the succeeded work ÷ working hours of one FTE in the same time')}>{t('FTE')}</Tooltip>,
      dataIndex: 'fte',
      width: 80,
      align: 'right',
      render: (value: number) => <span style={{ fontWeight: 550, color: palette.textStrong }}>{fte(value)}</span>,
    },
    ...(withCost && report
      ? [{ title: t('Cost saved'), dataIndex: 'costSaved', width: 130, align: 'right' as const, render: (value: number | null) => (value === null ? '–' : money(value, report.value)) }]
      : []),
  ];

  const recordColumns: TableProps<PerformanceRecordDto>['columns'] = [
    { title: t('Started'), dataIndex: 'startedAt', width: 160, render: (value: string) => formatDateTime(value) },
    { title: t('Business unit'), dataIndex: 'businessUnit', width: 140, render: (value: string | null) => value ?? <span style={{ color: palette.textSubtle }}>–</span> },
    {
      title: t('Task'),
      key: 'task',
      render: (_, record) => (
        <span>
          <Link to={`/tasks/${record.taskId}`}>{record.taskName}</Link>
          {record.scope === 'Loop' && <Tag style={{ marginInlineStart: 6 }}>{t('loop · line {line}', { line: record.line })}</Tag>}
        </span>
      ),
    },
    { title: t('Robot'), key: 'robot', width: 170, render: (_, record) => `${record.agentName}${record.machineName ? ` · ${record.machineName}` : ''}` },
    { title: t('Units'), dataIndex: 'unitCount', width: 70, align: 'right' },
    { title: t('Human'), dataIndex: 'humanSeconds', width: 90, align: 'right', render: (value: number) => hours(value) },
    { title: t('Robot'), dataIndex: 'robotSeconds', width: 90, align: 'right', render: (value: number) => hours(value) },
    { title: t('Result'), dataIndex: 'succeeded', width: 90, render: (value: boolean) => <Tag color={value ? 'success' : 'error'}>{value ? t('OK') : t('Failed')}</Tag> },
    { title: t('Run'), dataIndex: 'executionId', width: 80, render: (value: string) => <Link to={`/executions/${value}`}>#{value}</Link> },
  ];

  const totals = report?.totals;
  const value = report?.value;
  const saved = totals ? totals.humanSeconds - totals.robotSeconds : 0;

  return (
    <div className="flex flex-col gap-4">
      <Card styles={{ body: { padding: '12px 16px' } }}>
        <div className="flex flex-wrap items-center gap-3">
          <DatePicker.RangePicker value={range} onChange={(value) => { setRange(value ?? [null, null]); setPage(1); }} allowClear={false} />
          <Select allowClear placeholder={t('Business unit')} style={{ width: 180 }} value={businessUnitId} onChange={(value) => { setBusinessUnitId(value); setPage(1); }} options={units.map((unit) => ({ value: unit.id, label: unit.name }))} />
          <Select allowClear placeholder={t('Robot')} style={{ width: 160 }} value={agentId} onChange={(value) => { setAgentId(value); setPage(1); }} options={agents.map((agent) => ({ value: agent.id, label: agent.name }))} />
          <Select allowClear showSearch optionFilterProp="label" placeholder={t('Task')} style={{ width: 220 }} value={taskId} onChange={(value) => { setTaskId(value); setPage(1); }} options={tasks.map((task) => ({ value: task.id, label: task.name }))} />
          <Select allowClear placeholder={t('Scope')} style={{ width: 130 }} value={scope} onChange={(value) => { setScope(value); setPage(1); }} options={[{ value: 'Task', label: t('Whole runs') }, { value: 'Loop', label: t('Loop rounds') }]} />
          <Tooltip title={t('Excel workbook: the summary with FTE and cost, the trend and every record of the period')}>
            <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportExcel()} className="ml-auto">
              {t('Export to Excel')}
            </Button>
          </Tooltip>
        </div>
      </Card>

      {report && totals && value && (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard
              label={t('Full-time employees (FTE)')}
              value={fte(totals.fte)}
              hint={t('people working full time on this work')}
              tone={palette.success}
            />
            <StatCard
              label={t('Human work taken over')}
              value={hours(totals.succeededHumanSeconds)}
              hint={t('{hours} a year at this pace', { hours: t('{hours}h', { hours: Math.round(value.annualHoursSaved).toLocaleString(getLocale()) }) })}
              tone={palette.success}
            />
            <StatCard
              label={t('Labour cost saved')}
              value={totals.costSaved === null ? '–' : money(totals.costSaved, value)}
              hint={value.annualCostSaved === null ? t('Set the cost of one working hour in Settings') : t('{amount} a year at this pace', { amount: money(value.annualCostSaved, value) })}
              tone={totals.costSaved === null ? palette.textSubtle : palette.success}
            />
            <StatCard
              label={t('Time saved')}
              value={`${saved < 0 ? '−' : ''}${hours(Math.abs(saved))}`}
              hint={savedPercent(totals) === null ? t('Give the tasks a human time per unit to see savings') : t('human time − robot time, {percent}% faster', { percent: savedPercent(totals) })}
              tone={saved >= 0 ? palette.success : palette.danger}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard
              label={t('Units of work')}
              value={totals.unitCount.toLocaleString(getLocale())}
              hint={t('{records} records · {percent}% succeeded', {
                records: totals.records.toLocaleString(getLocale()),
                percent: totals.records > 0 ? Math.round((totals.succeeded / totals.records) * 100) : 0,
              })}
              tone={palette.textStrong}
            />
            <StatCard label={t('Human time')} value={hours(totals.humanSeconds)} hint={t('what people would have needed')} tone={palette.textStrong} />
            <StatCard label={t('Robot time')} value={hours(totals.robotSeconds)} hint={t('what the robots needed')} tone={palette.textStrong} />
          </div>
          <div style={{ color: palette.textMuted, fontSize: 12.5, marginTop: -4 }}>
            {t('1 FTE = {hours} working hours a month', { hours: value.fteHoursPerMonth.toLocaleString(getLocale()) })}
            {withCost && <> · {t('one working hour costs {amount}', { amount: money(value.hourlyCost, value) })}</>}
            {' · '}
            {t('failed work is not counted')}
            {canManageSettings && (
              <>
                {' · '}
                <Link to="/admin/settings">{t('Change in Settings')}</Link>
              </>
            )}
          </div>

          <Card title={report.trend.unit === 'day' ? t('Work taken over per day') : t('Work taken over per month')} styles={{ body: { paddingTop: 8 } }}>
            {totals.records === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No measured work in this period')} />
            ) : (
              <Suspense fallback={<Skeleton active paragraph={{ rows: 5 }} />}>
                <SavingsChart data={chartData} />
              </Suspense>
            )}
          </Card>
        </>
      )}

      <Card
        title={t('By')}
        extra={<Segmented value={groupBy} onChange={(value) => setGroupBy(value as PerformanceGrouping)} options={(Object.keys(GROUP_LABELS) as PerformanceGrouping[]).map((key) => ({ value: key, label: GROUP_LABELS[key] }))} />}
        styles={{ body: { padding: 0 } }}
      >
        <Table<PerformanceGroup>
          rowKey={(group) => group.key ?? 'none'}
          size="small"
          columns={groupColumns}
          dataSource={report?.groups ?? []}
          loading={isFetching && !report}
          pagination={false}
          locale={{ emptyText: <Empty image={<LineChartOutlined style={{ fontSize: 40, color: palette.textSubtle }} />} description={t('No measured work in this period. Turn on measurement in Task details, or use {command}.', { command: 'loop --measure:true' })} /> }}
        />
      </Card>

      <Card title={t('Records')} styles={{ body: { padding: 0 } }}>
        <Table<PerformanceRecordDto>
          rowKey="id"
          size="small"
          columns={recordColumns}
          dataSource={report?.records.items ?? []}
          loading={isFetching && !report}
          pagination={{ current: page, pageSize: 50, total: report?.records.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (total) => t('{count} records', { count: total.toLocaleString(getLocale()) }) }}
        />
      </Card>
    </div>
  );
}

// ─── Business units ────────────────────────────────────────────────────

function BusinessUnitsTab() {
  const { message, modal } = App.useApp();
  const { data: units = [], isPending } = useBusinessUnits(true, true);
  const { create, update, remove } = useBusinessUnitMutations();
  const [editing, setEditing] = useState<{ open: boolean; unit: BusinessUnitDto | null }>({ open: false, unit: null });
  const [form] = Form.useForm<{ name: string; description?: string; isActive: boolean }>();

  const openForm = (unit: BusinessUnitDto | null) => {
    form.resetFields();
    form.setFieldsValue(unit ? { name: unit.name, description: unit.description ?? '', isActive: unit.isActive } : { name: '', description: '', isActive: true });
    setEditing({ open: true, unit });
  };

  const submit = async () => {
    const values = await form.validateFields();
    try {
      if (editing.unit) await update.mutateAsync({ id: editing.unit.id, request: values });
      else await create.mutateAsync(values);
      message.success(t('{name} saved', { name: values.name }));
      setEditing({ open: false, unit: null });
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmRemove = (unit: BusinessUnitDto) =>
    modal.confirm({
      title: t('Delete {name}?', { name: unit.name }),
      content: unit.taskCount > 0 ? t('Tasks and records refer to it, so it is deactivated and kept for the report.') : t('The unit is removed.'),
      okText: t('Delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await remove.mutateAsync(unit.id);
        } catch (error) {
          message.error(getErrorMessage(error));
        }
      },
    });

  const columns: TableProps<BusinessUnitDto>['columns'] = [
    {
      title: t('Business unit'),
      key: 'name',
      render: (_, unit) => (
        <div>
          <span style={{ fontWeight: 550, color: palette.textStrong }}>{unit.name}</span>
          {!unit.isActive && <Tag style={{ marginInlineStart: 8 }}>{t('inactive')}</Tag>}
          {unit.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{unit.description}</div>}
        </div>
      ),
    },
    { title: t('Tasks'), dataIndex: 'taskCount', width: 90, align: 'right' },
    {
      title: '',
      key: 'actions',
      width: 100,
      render: (_, unit) => (
        <Space size={0}>
          <Button type="text" icon={<EditOutlined />} onClick={() => openForm(unit)} aria-label={t('Edit')} />
          <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmRemove(unit)} aria-label={t('Delete')} />
        </Space>
      ),
    },
  ];

  return (
    <Card
      title={t('Business units')}
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openForm(null)}>
          {t('New business unit')}
        </Button>
      }
      styles={{ body: { padding: 0 } }}
    >
      <Table<BusinessUnitDto> rowKey="id" columns={columns} dataSource={units} loading={isPending} pagination={false} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('No business units yet. Create the departments automations work for (Finance, HR, Sales…).')} /> }} />
      <Modal open={editing.open} title={editing.unit ? t('Edit business unit') : t('New business unit')} okText={t('Save')} onOk={() => void submit()} onCancel={() => setEditing({ open: false, unit: null })} confirmLoading={create.isPending || update.isPending} destroyOnHidden>
        <Form form={form} layout="vertical" className="mt-4">
          <Form.Item name="name" label={t('Name')} rules={[{ required: true, message: t('Give the unit a name') }, { max: 100 }]}>
            <Input placeholder={t('Finance')} autoFocus />
          </Form.Item>
          <Form.Item name="description" label={t('Description')} rules={[{ max: 500 }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="isActive" label={t('Active')} valuePropName="checked" extra={t('Inactive units are not offered for new tasks but stay in the report.')}>
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

/** Robot time against human time per business unit, task and robot (performance.view). */
export default function PerformancePage() {
  return (
    <div>
      <PageHeader
        title={t('Performance')}
        description={t('How much work the robots do and how much time they save: runs of tasks with measurement on and rounds of {command}, against the time a person would need.', { command: 'loop --measure:true' })}
      />
      <Tabs
        items={[
          { key: 'report', label: t('Report'), children: <ReportTab /> },
          { key: 'units', label: t('Business units'), children: <BusinessUnitsTab /> },
        ]}
      />
    </div>
  );
}
