import { useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Card, DatePicker, Descriptions, Drawer, Empty, Form, Input, InputNumber, Select, Switch, Table, Tabs, Tag, Tooltip, type TableProps } from 'antd';
import { CheckCircleOutlined, DownloadOutlined, InboxOutlined, PaperClipOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import type { HumanTaskDto, HumanTaskField, HumanTaskStatus } from '@botream/shared';
import { PageHeader } from '@/components/Common/PageHeader';
import { useCompleteHumanTask, useHumanTaskAttachment, useHumanTasks } from '@/hooks/useHumanTasks';
import { t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { formatDateTime, formatRelativeTime } from '@/utils/format';

const STATUS_TAG: Record<HumanTaskStatus, { color: string; label: string }> = {
  Open: { color: 'processing', label: t('Open') },
  Completed: { color: 'success', label: t('Completed') },
  Cancelled: { color: 'default', label: t('Cancelled') },
  Expired: { color: 'warning', label: t('Expired') },
};

/** Buttons that turn something down look like it. */
const NEGATIVE = /reject|decline|deny|refuse|cancel|return|red|iade/i;

type FormValue = string | number | boolean | Dayjs | null | undefined;

function toFormValue(field: HumanTaskField, value: HumanTaskDto['values'][string] | undefined): FormValue {
  if (value === null || value === undefined) return field.type === 'boolean' ? false : undefined;
  if (field.type === 'date') return dayjs(String(value));
  return value;
}

function fromFormValue(field: HumanTaskField, value: FormValue): string | number | boolean | null {
  if (value === undefined || value === null || value === '') return field.type === 'boolean' ? false : null;
  if (dayjs.isDayjs(value)) return value.format('YYYY-MM-DD');
  return value;
}

/** The control of a field; Form.Item hands it value/checked and onChange, which go on to the antd control. */
function FieldInput({ field, disabled, ...control }: { field: HumanTaskField; disabled: boolean; value?: never; checked?: never; onChange?: never; id?: string }) {
  switch (field.type) {
    case 'multiline':
      return <Input.TextArea {...control} autoSize={{ minRows: 3, maxRows: 12 }} disabled={disabled} />;
    case 'number':
      return <InputNumber {...control} className="w-full" disabled={disabled} />;
    case 'date':
      return <DatePicker {...control} className="w-full" format="DD.MM.YYYY" disabled={disabled} />;
    case 'boolean':
      return <Switch {...control} disabled={disabled} />;
    case 'choice':
      return <Select {...control} options={(field.options ?? []).map((option) => ({ value: option, label: option }))} disabled={disabled} allowClear={!field.required} />;
    default:
      return <Input {...control} disabled={disabled} />;
  }
}

/** The file next to the form: PDFs and pictures shown, text as text, anything else to download. */
function Attachment({ task }: { task: HumanTaskDto }) {
  const { data: blob, isPending, error } = useHumanTaskAttachment(task.attachment ? task.id : null);
  const [text, setText] = useState<string | null>(null);
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const type = task.attachment?.contentType ?? '';
  useEffect(() => {
    if (blob && type.startsWith('text/')) void blob.text().then(setText);
  }, [blob, type]);

  if (!task.attachment) return null;
  if (error) return <Alert type="error" showIcon message={getErrorMessage(error, t('The file could not be loaded'))} />;
  if (isPending || !url) return <div style={{ color: palette.textMuted }}>{t('Loading {name}…', { name: task.attachment.name })}</div>;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate" style={{ color: palette.textMuted, fontSize: 13 }}>
          <PaperClipOutlined /> {task.attachment.name}
        </span>
        <Button size="small" icon={<DownloadOutlined />} href={url} download={task.attachment.name}>
          {t('Download')}
        </Button>
      </div>
      {type === 'application/pdf' ? (
        <iframe title={task.attachment.name} src={url} className="min-h-0 w-full flex-1 rounded-lg" style={{ border: `1px solid ${palette.border}`, minHeight: 560 }} />
      ) : type.startsWith('image/') ? (
        <div className="min-h-0 flex-1 overflow-auto rounded-lg" style={{ border: `1px solid ${palette.border}` }}>
          <img src={url} alt={task.attachment.name} style={{ maxWidth: '100%' }} />
        </div>
      ) : type.startsWith('text/') ? (
        <pre className="m-0 min-h-0 flex-1 overflow-auto rounded-lg p-3" style={{ border: `1px solid ${palette.border}`, background: palette.surface, fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
          {text ?? ''}
        </pre>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('This file cannot be shown here: download it to open it.')} />
      )}
    </div>
  );
}

/** One task: its form (and file) to complete, or what was entered once it is closed. */
function TaskDrawer({ task, onClose }: { task: HumanTaskDto | null; onClose: () => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm<Record<string, FormValue>>();
  const complete = useCompleteHumanTask();
  const [pressed, setPressed] = useState<string | null>(null);

  if (!task) return <Drawer open={false} />;
  const editable = task.canComplete;

  const finish = async (outcome: string) => {
    const entered = await form.validateFields();
    setPressed(outcome);
    try {
      await complete.mutateAsync({ id: task.id, request: { outcome, values: Object.fromEntries(task.fields.map((field) => [field.name, fromFormValue(field, entered[field.name])])) } });
      message.success(`${task.title}: ${outcome}`);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('The task could not be completed')));
    } finally {
      setPressed(null);
    }
  };

  const formPanel = (
    <div className="flex flex-col">
      {task.description && <div className="mb-4" style={{ color: palette.text, whiteSpace: 'pre-wrap' }}>{task.description}</div>}
      <Form
        // A new form per task: its values are the task's.
        key={`${task.id}-${task.status}`}
        form={form}
        layout="vertical"
        requiredMark={editable}
        initialValues={Object.fromEntries(task.fields.map((field) => [field.name, toFormValue(field, task.values[field.name])]))}
      >
        {task.fields.map((field) => (
          <Form.Item
            key={field.name}
            name={field.name}
            label={field.name}
            valuePropName={field.type === 'boolean' ? 'checked' : 'value'}
            required={editable && field.required && !field.readonly && field.type !== 'boolean'}
            rules={editable && field.required && !field.readonly && field.type !== 'boolean' ? [{ required: true, message: t('{name} is required', { name: field.name }) }] : []}
            tooltip={field.readonly && editable ? t('Filled in by the task; it cannot be changed') : undefined}
          >
            <FieldInput field={field} disabled={!editable || field.readonly} />
          </Form.Item>
        ))}
      </Form>
      {!editable && (
        <Descriptions size="small" column={1} bordered className="mt-2">
          <Descriptions.Item label={t('Status')}>
            <Tag color={STATUS_TAG[task.status].color} bordered={false}>
              {STATUS_TAG[task.status].label}
            </Tag>
          </Descriptions.Item>
          {task.outcome && <Descriptions.Item label={t('Outcome')}>{task.outcome}</Descriptions.Item>}
          {task.completedBy && <Descriptions.Item label={t('Completed by')}>{task.completedBy}</Descriptions.Item>}
          {task.completedAt && <Descriptions.Item label={t('When')}>{formatDateTime(task.completedAt)}</Descriptions.Item>}
        </Descriptions>
      )}
    </div>
  );

  return (
    <Drawer
      open
      onClose={onClose}
      width={task.attachment ? 'min(1280px, 96vw)' : 560}
      title={
        <div className="min-w-0">
          <div className="truncate">{task.title}</div>
          <div style={{ fontWeight: 400, fontSize: 12.5, color: palette.textMuted }}>
            {t('From {task}', { task: task.taskName })} · {formatRelativeTime(task.createdAt)}
            {task.dueAt && task.status === 'Open' ? ` · ${t('due {time}', { time: formatRelativeTime(task.dueAt) })}` : ''}
          </div>
        </div>
      }
      footer={
        editable ? (
          <div className="flex flex-wrap justify-end gap-2">
            {task.outcomes.map((outcome, index) => (
              <Button
                key={outcome}
                type={index === 0 && !NEGATIVE.test(outcome) ? 'primary' : 'default'}
                danger={NEGATIVE.test(outcome)}
                loading={pressed === outcome}
                disabled={pressed !== null && pressed !== outcome}
                onClick={() => void finish(outcome)}
              >
                {outcome}
              </Button>
            ))}
          </div>
        ) : null
      }
      destroyOnHidden
    >
      {task.attachment ? (
        <div className="grid h-full grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
          <div className="min-w-0 overflow-auto">{formPanel}</div>
          <div className="min-h-0 min-w-0">
            <Attachment task={task} />
          </div>
        </div>
      ) : (
        formPanel
      )}
    </Drawer>
  );
}

/** The Inbox: forms running tasks ask people to check, correct or approve. */
export default function InboxPage() {
  const [view, setView] = useState<'open' | 'done'>('open');
  const { data: tasks = [], isPending } = useHumanTasks(view);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = tasks.find((task) => task.id === selectedId) ?? null;

  const columns: TableProps<HumanTaskDto>['columns'] = [
    {
      title: t('Task'),
      key: 'title',
      render: (_, task) => (
        <div className="min-w-0">
          <div className="flex items-center gap-2" style={{ fontWeight: 550, color: palette.textStrong }}>
            {task.title}
            {task.attachment && (
              <Tooltip title={task.attachment.name}>
                <PaperClipOutlined style={{ color: palette.textMuted }} />
              </Tooltip>
            )}
          </div>
          <div style={{ color: palette.textMuted, fontSize: 12 }}>{t('From {task}', { task: task.taskName })}</div>
        </div>
      ),
    },
    {
      title: t('For'),
      key: 'assignees',
      render: (_, task) =>
        task.assignees.length === 0 ? (
          <span style={{ color: palette.textMuted }}>{t('Anyone')}</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {task.assignees.map((assignee) => (
              <Tag key={assignee} bordered={false} style={{ marginInlineEnd: 0 }}>
                {assignee}
              </Tag>
            ))}
          </div>
        ),
    },
    view === 'open'
      ? {
          title: t('Waiting since'),
          key: 'created',
          render: (_, task) => <Tooltip title={formatDateTime(task.createdAt)}>{formatRelativeTime(task.createdAt)}</Tooltip>,
        }
      : {
          title: t('Result'),
          key: 'result',
          render: (_, task) => (
            <span className="inline-flex flex-wrap items-center gap-2">
              <Tag color={STATUS_TAG[task.status].color} bordered={false} style={{ marginInlineEnd: 0 }}>
                {task.status === 'Completed' && task.outcome ? task.outcome : STATUS_TAG[task.status].label}
              </Tag>
              <span style={{ color: palette.textMuted, fontSize: 12 }}>
                {task.completedBy ? `${task.completedBy} · ` : ''}
                {task.completedAt ? formatRelativeTime(task.completedAt) : ''}
              </span>
            </span>
          ),
        },
    ...(view === 'open'
      ? [
          {
            title: t('Due'),
            key: 'due',
            render: (_: unknown, task: HumanTaskDto) =>
              task.dueAt ? (
                <Tooltip title={formatDateTime(task.dueAt)}>
                  <span style={{ color: new Date(task.dueAt).getTime() - Date.now() < 60 * 60_000 ? palette.danger : palette.text }}>{formatRelativeTime(task.dueAt)}</span>
                </Tooltip>
              ) : (
                <span style={{ color: palette.textSubtle }}>{t('No limit')}</span>
              ),
          },
        ]
      : []),
  ];

  return (
    <div>
      <PageHeader title={t('Inbox')} description={t('Forms that running tasks ask people to check, complete or approve. The task goes on with what you enter and the button you press.')} />
      <Card styles={{ body: { paddingTop: 4 } }}>
        <Tabs
          activeKey={view}
          onChange={(key) => setView(key as 'open' | 'done')}
          items={[
            { key: 'open', label: t('Open') },
            { key: 'done', label: t('Done') },
          ]}
        />
        <Table
          rowKey="id"
          loading={isPending}
          columns={columns}
          dataSource={tasks}
          pagination={tasks.length > 20 ? { pageSize: 20 } : false}
          onRow={(task) => ({ onClick: () => setSelectedId(task.id), style: { cursor: 'pointer' } })}
          locale={{
            emptyText: (
              <Empty
                image={view === 'open' ? <CheckCircleOutlined style={{ fontSize: 40, color: palette.success }} /> : <InboxOutlined style={{ fontSize: 40, color: palette.textSubtle }} />}
                description={view === 'open' ? t('Nothing is waiting for you') : t('No completed tasks yet')}
              />
            ),
          }}
        />
      </Card>
      <TaskDrawer task={selected} onClose={() => setSelectedId(null)} />
    </div>
  );
}
