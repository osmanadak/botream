import { useEffect } from 'react';
import { App, Form, Input, Modal, Radio, Select, Switch, Tag } from 'antd';
import type { ScheduleDto } from '@task1/shared';
import { useAgentGroups } from '@/hooks/useAdmin';
import { useAgents } from '@/hooks/useExecutions';
import { useScheduleMutations } from '@/hooks/useSchedules';
import { useTaskInterface, useTaskList } from '@/hooks/useTasks';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { CronBuilder } from './CronBuilder';

/** Target select values: 'any', 'agent:<id>' or 'group:<id>'. */
const ANY_AGENT = 'any';

function targetOf(value: string): { agentId: number | null; agentGroupId: number | null } {
  const [kind, id] = value.split(':');
  if (kind === 'agent') return { agentId: Number(id), agentGroupId: null };
  if (kind === 'group') return { agentId: null, agentGroupId: Number(id) };
  return { agentId: null, agentGroupId: null };
}

interface Values {
  name: string;
  taskId?: number;
  agent: string;
  cronExpression: string;
  missedExecutionPolicy: 'Skip' | 'RunOnce';
  isActive: boolean;
  [input: `input:${string}`]: string | undefined;
}

interface ScheduleFormModalProps {
  open: boolean;
  /** Null creates a new schedule. */
  schedule: ScheduleDto | null;
  onClose: () => void;
}

export function ScheduleFormModal({ open, schedule, onClose }: ScheduleFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { data: tasks = [] } = useTaskList({ workspace: 'public' });
  const { data: agents = [] } = useAgents(open);
  const { data: groups = [] } = useAgentGroups(open);
  const taskId = Form.useWatch('taskId', form);
  const { data: taskInterface } = useTaskInterface(taskId);
  const { create, update } = useScheduleMutations();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({
      name: schedule?.name ?? '',
      taskId: schedule?.taskId,
      agent: schedule?.agentId ? `agent:${schedule.agentId}` : schedule?.agentGroupId ? `group:${schedule.agentGroupId}` : ANY_AGENT,
      cronExpression: schedule?.cronExpression ?? '',
      missedExecutionPolicy: schedule?.missedExecutionPolicy ?? 'Skip',
      isActive: schedule?.isActive ?? true,
      ...Object.fromEntries(Object.entries(schedule?.inputs ?? {}).map(([name, value]) => [`input:${name}`, typeof value === 'string' ? value : JSON.stringify(value)])),
    });
  }, [open, schedule, form]);

  const submit = async () => {
    const values = await form.validateFields();
    const inputs = Object.fromEntries(
      (taskInterface?.inputs ?? [])
        .map((input) => [input.name, values[`input:${input.name}`]] as const)
        .filter(([, value]) => value !== undefined && value !== ''),
    );
    const request = {
      name: values.name.trim(),
      taskId: values.taskId!,
      ...targetOf(values.agent),
      cronExpression: values.cronExpression,
      missedExecutionPolicy: values.missedExecutionPolicy,
      isActive: values.isActive,
      inputs,
    };
    try {
      if (schedule) await update.mutateAsync({ id: schedule.id, request });
      else await create.mutateAsync(request);
      message.success(schedule ? 'Schedule saved' : `Schedule ${request.name} created`);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not save the schedule'));
    }
  };

  return (
    <Modal
      title={schedule ? 'Edit schedule' : 'New schedule'}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={schedule ? 'Save' : 'Create'}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      width={620}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Enter a name' }, { max: 100 }]}>
          <Input placeholder="e.g. Morning invoice import" autoFocus />
        </Form.Item>
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item name="taskId" label="Task" rules={[{ required: true, message: 'Choose a task' }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Task to run"
              options={tasks.map((task) => ({
                value: task.id,
                label: task.name,
                disabled: task.versionNumber === null,
                title: task.versionNumber === null ? 'Push the task before scheduling it: schedules run its public version' : undefined,
              }))}
            />
          </Form.Item>
          <Form.Item name="agent" label="Runs on">
            <Select
              showSearch
              optionFilterProp="label"
              options={[
                { value: ANY_AGENT, label: 'Any available agent' },
                ...(groups.length > 0
                  ? [{ label: 'Agent groups', options: groups.map((group) => ({ value: `group:${group.id}`, label: `${group.name} (${group.agents.length} agents)` })) }]
                  : []),
                {
                  label: 'Agents',
                  options: agents.map((agent) => ({
                    value: `agent:${agent.id}`,
                    label: `${agent.name}${agent.approvalStatus !== 'Approved' ? ' (not approved)' : agent.status === 'Offline' ? ' (offline)' : ''}`,
                  })),
                },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item name="cronExpression" label="When" rules={[{ required: true, message: 'Choose when to run' }]}>
          <CronBuilder />
        </Form.Item>

        {taskInterface && taskInterface.inputs.length > 0 && (
          <>
            <div className="mb-2" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
              INPUTS
            </div>
            <div className="grid grid-cols-2 gap-x-4">
              {taskInterface.inputs.map((input) => (
                <Form.Item
                  key={input.name}
                  name={`input:${input.name}`}
                  label={
                    <span className="flex items-center gap-2">
                      {input.name}
                      <Tag bordered={false} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                        {input.type}
                      </Tag>
                    </span>
                  }
                  rules={input.isRequired && input.defaultValue === null ? [{ required: true, message: `${input.name} is required` }] : []}
                >
                  <Input placeholder={input.defaultValue ?? undefined} />
                </Form.Item>
              ))}
            </div>
          </>
        )}

        <Form.Item
          name="missedExecutionPolicy"
          label="If a run is missed"
          extra="A run is missed when the server was not running at the scheduled time."
        >
          <Radio.Group
            options={[
              { value: 'Skip', label: 'Skip it' },
              { value: 'RunOnce', label: 'Run once when back (within 24 h)' },
            ]}
          />
        </Form.Item>
        <Form.Item name="isActive" label="Active" valuePropName="checked" className="mb-0">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
