import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Card, DatePicker, Empty, Form, Input, Modal, Segmented, Select, Space, Switch, Table, Tabs, Tag, Tooltip, type TableProps } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, LineChartOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import type { BusinessUnitDto, PerformanceGroup, PerformanceGrouping, PerformanceQuery, PerformanceRecordDto, PerformanceScope, PerformanceTotals } from '@task1/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useBusinessUnitMutations, useBusinessUnits, usePerformanceReport } from '@/hooks/usePerformance';
import { useAgents } from '@/hooks/useExecutions';
import { useTaskList } from '@/hooks/useTasks';
import { performanceService } from '@/services/performanceService';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime } from '@/utils/format';

/** Seconds as "3h 12m" / "45s"; the report deals in hours, not milliseconds. */
function hours(seconds: number): string {
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole}s`;
  const h = Math.floor(whole / 3600);
  const m = Math.round((whole % 3600) / 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

function savedPercent(totals: PerformanceTotals): number | null {
  return totals.humanSeconds > 0 ? Math.round(((totals.humanSeconds - totals.robotSeconds) / totals.humanSeconds) * 100) : null;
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

const GROUP_LABELS: Record<PerformanceGrouping, string> = { task: 'Task', businessUnit: 'Business unit', agent: 'Robot', day: 'Day', month: 'Month' };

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
      message.error(getErrorMessage(error, 'The report could not be exported'));
    } finally {
      setExporting(false);
    }
  };

  const groupColumns: TableProps<PerformanceGroup>['columns'] = [
    { title: GROUP_LABELS[groupBy], dataIndex: 'label', render: (label: string, group) => (groupBy === 'task' && group.key ? <Link to={`/tasks/${group.key}`}>{label}</Link> : label) },
    { title: 'Records', dataIndex: 'records', width: 90, align: 'right' },
    { title: 'Succeeded', key: 'succeeded', width: 100, align: 'right', render: (_, group) => `${group.succeeded} (${group.records > 0 ? Math.round((group.succeeded / group.records) * 100) : 0}%)` },
    { title: 'Units', dataIndex: 'unitCount', width: 90, align: 'right' },
    { title: 'Human time', dataIndex: 'humanSeconds', width: 110, align: 'right', render: (value: number) => hours(value) },
    { title: 'Robot time', dataIndex: 'robotSeconds', width: 110, align: 'right', render: (value: number) => hours(value) },
    {
      title: 'Saved',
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
  ];

  const recordColumns: TableProps<PerformanceRecordDto>['columns'] = [
    { title: 'Started', dataIndex: 'startedAt', width: 160, render: (value: string) => formatDateTime(value) },
    { title: 'Business unit', dataIndex: 'businessUnit', width: 140, render: (value: string | null) => value ?? <span style={{ color: palette.textSubtle }}>–</span> },
    {
      title: 'Task',
      key: 'task',
      render: (_, record) => (
        <span>
          <Link to={`/tasks/${record.taskId}`}>{record.taskName}</Link>
          {record.scope === 'Loop' && <Tag style={{ marginInlineStart: 6 }}>loop · line {record.line}</Tag>}
        </span>
      ),
    },
    { title: 'Robot', key: 'robot', width: 170, render: (_, record) => `${record.agentName}${record.machineName ? ` · ${record.machineName}` : ''}` },
    { title: 'Units', dataIndex: 'unitCount', width: 70, align: 'right' },
    { title: 'Human', dataIndex: 'humanSeconds', width: 90, align: 'right', render: (value: number) => hours(value) },
    { title: 'Robot', dataIndex: 'robotSeconds', width: 90, align: 'right', render: (value: number) => hours(value) },
    { title: 'Result', dataIndex: 'succeeded', width: 90, render: (value: boolean) => <Tag color={value ? 'success' : 'error'}>{value ? 'OK' : 'Failed'}</Tag> },
    { title: 'Run', dataIndex: 'executionId', width: 80, render: (value: string) => <Link to={`/executions/${value}`}>#{value}</Link> },
  ];

  const totals = report?.totals;
  const saved = totals ? totals.humanSeconds - totals.robotSeconds : 0;

  return (
    <div className="flex flex-col gap-4">
      <Card styles={{ body: { padding: '12px 16px' } }}>
        <div className="flex flex-wrap items-center gap-3">
          <DatePicker.RangePicker value={range} onChange={(value) => { setRange(value ?? [null, null]); setPage(1); }} allowClear={false} />
          <Select allowClear placeholder="Business unit" style={{ width: 180 }} value={businessUnitId} onChange={(value) => { setBusinessUnitId(value); setPage(1); }} options={units.map((unit) => ({ value: unit.id, label: unit.name }))} />
          <Select allowClear placeholder="Robot" style={{ width: 160 }} value={agentId} onChange={(value) => { setAgentId(value); setPage(1); }} options={agents.map((agent) => ({ value: agent.id, label: agent.name }))} />
          <Select allowClear showSearch optionFilterProp="label" placeholder="Task" style={{ width: 220 }} value={taskId} onChange={(value) => { setTaskId(value); setPage(1); }} options={tasks.map((task) => ({ value: task.id, label: task.name }))} />
          <Select allowClear placeholder="Scope" style={{ width: 130 }} value={scope} onChange={(value) => { setScope(value); setPage(1); }} options={[{ value: 'Task', label: 'Whole runs' }, { value: 'Loop', label: 'Loop rounds' }]} />
          <Tooltip title="Excel workbook: a summary sheet and every record of the period">
            <Button icon={<DownloadOutlined />} loading={exporting} onClick={() => void exportExcel()} className="ml-auto">
              Export to Excel
            </Button>
          </Tooltip>
        </div>
      </Card>

      {totals && (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <StatCard label="Units of work" value={totals.unitCount.toLocaleString()} hint={`${totals.records.toLocaleString()} records · ${totals.records > 0 ? Math.round((totals.succeeded / totals.records) * 100) : 0}% succeeded`} />
          <StatCard label="Human time" value={hours(totals.humanSeconds)} hint="what people would have needed" tone={palette.textStrong} />
          <StatCard label="Robot time" value={hours(totals.robotSeconds)} hint="what the robots needed" tone={palette.textStrong} />
          <StatCard
            label="Time saved"
            value={`${saved < 0 ? '−' : ''}${hours(Math.abs(saved))}`}
            hint={savedPercent(totals) === null ? 'Give the tasks a human time per unit to see savings' : `${savedPercent(totals)}% of the human time`}
            tone={saved >= 0 ? palette.success : palette.danger}
          />
        </div>
      )}

      <Card
        title="By"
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
          locale={{ emptyText: <Empty image={<LineChartOutlined style={{ fontSize: 40, color: palette.textSubtle }} />} description="No measured work in this period. Turn on measurement in Task details, or use loop --measure:true." /> }}
        />
      </Card>

      <Card title="Records" styles={{ body: { padding: 0 } }}>
        <Table<PerformanceRecordDto>
          rowKey="id"
          size="small"
          columns={recordColumns}
          dataSource={report?.records.items ?? []}
          loading={isFetching && !report}
          pagination={{ current: page, pageSize: 50, total: report?.records.total ?? 0, onChange: setPage, showSizeChanger: false, showTotal: (total) => `${total.toLocaleString()} records` }}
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
      message.success(`${values.name} saved`);
      setEditing({ open: false, unit: null });
    } catch (error) {
      message.error(getErrorMessage(error));
    }
  };

  const confirmRemove = (unit: BusinessUnitDto) =>
    modal.confirm({
      title: `Delete ${unit.name}?`,
      content: unit.taskCount > 0 ? 'Tasks and records refer to it, so it is deactivated and kept for the report.' : 'The unit is removed.',
      okText: 'Delete',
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
      title: 'Business unit',
      key: 'name',
      render: (_, unit) => (
        <div>
          <span style={{ fontWeight: 550, color: palette.textStrong }}>{unit.name}</span>
          {!unit.isActive && <Tag style={{ marginInlineStart: 8 }}>inactive</Tag>}
          {unit.description && <div style={{ color: palette.textMuted, fontSize: 12 }}>{unit.description}</div>}
        </div>
      ),
    },
    { title: 'Tasks', dataIndex: 'taskCount', width: 90, align: 'right' },
    {
      title: '',
      key: 'actions',
      width: 100,
      render: (_, unit) => (
        <Space size={0}>
          <Button type="text" icon={<EditOutlined />} onClick={() => openForm(unit)} aria-label="Edit" />
          <Button type="text" danger icon={<DeleteOutlined />} onClick={() => confirmRemove(unit)} aria-label="Delete" />
        </Space>
      ),
    },
  ];

  return (
    <Card
      title="Business units"
      extra={
        <Button type="primary" icon={<PlusOutlined />} onClick={() => openForm(null)}>
          New business unit
        </Button>
      }
      styles={{ body: { padding: 0 } }}
    >
      <Table<BusinessUnitDto> rowKey="id" columns={columns} dataSource={units} loading={isPending} pagination={false} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No business units yet. Create the departments automations work for (Finance, HR, Sales…)." /> }} />
      <Modal open={editing.open} title={editing.unit ? 'Edit business unit' : 'New business unit'} okText="Save" onOk={() => void submit()} onCancel={() => setEditing({ open: false, unit: null })} confirmLoading={create.isPending || update.isPending} destroyOnHidden>
        <Form form={form} layout="vertical" className="mt-4">
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the unit a name' }, { max: 100 }]}>
            <Input placeholder="Finance" autoFocus />
          </Form.Item>
          <Form.Item name="description" label="Description" rules={[{ max: 500 }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Form.Item name="isActive" label="Active" valuePropName="checked" extra="Inactive units are not offered for new tasks but stay in the report.">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}

/** Robot time against human time per business unit, task and robot; Admins only. */
export default function PerformancePage() {
  return (
    <div>
      <PageHeader
        title="Performance"
        description="How much work the robots do and how much time they save: runs of tasks with measurement on and rounds of loop --measure:true, against the time a person would need."
      />
      <Tabs
        items={[
          { key: 'report', label: 'Report', children: <ReportTab /> },
          { key: 'units', label: 'Business units', children: <BusinessUnitsTab /> },
        ]}
      />
    </div>
  );
}
