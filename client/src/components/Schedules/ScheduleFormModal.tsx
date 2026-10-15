import { useEffect } from 'react';
import { App, Form, Input, Modal, Radio, Select, Switch, Tag } from 'antd';
import type { ScheduleDto } from '@task1/shared';
import { useAgentGroups } from '@/hooks/useAdmin';
import { useAgents } from '@/hooks/useExecutions';
import { useScheduleMutations } from '@/hooks/useSchedules';
import { useTaskInterface, useTaskList } from '@/hooks/useTasks';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { CronBuilder } from './CronBuilder';

/** Target select values: 'any', 'agent:<id>' or 'group:<id>'. */
const ANY_AGENT = 'any';

/** How long a run may wait for a free agent (minutes; 0 skips it). */
const WAIT_CHOICES = [0, 15, 30, 60, 120, 240, 480, 1440];

function formatWait(minutes: number): string {
  if (minutes < 60) return t('{minutes} min', { minutes });
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? t('{hours} h', { hours }) : t('{hours} h {minutes} min', { hours, minutes: minutes % 60 });
}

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
  waitForAgentMinutes: number;
  wakeAgents: boolean;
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
  const agent = Form.useWatch('agent', form);
  const wakeAgents = Form.useWatch('wakeAgents', form);
  const waitForAgentMinutes = Form.useWatch('waitForAgentMinutes', form);
  const { data: taskInterface } = useTaskInterface(taskId);
  const { create, update } = useScheduleMutations();

  // Agents that never reported a wired network card (older agents, Wi-Fi only) cannot be woken.
  const targets = agent?.startsWith('agent:')
    ? agents.filter((candidate) => `agent:${candidate.id}` === agent)
    : agent?.startsWith('group:')
      ? agents.filter((candidate) => groups.find((group) => `group:${group.id}` === agent)?.agents.some((member) => member.id === candidate.id))
      : [];
  const unwakeable = targets.filter((candidate) => !candidate.canWake).map((candidate) => candidate.name);
  const wakeWarning =
    unwakeable.length > 0
      ? unwakeable.length === 1
        ? t('{agents} has not reported a wired network card yet, so it cannot be woken. Agents report their cards each time they connect.', { agents: unwakeable[0] })
        : t('{agents} have not reported a wired network card yet, so they cannot be woken. Agents report their cards each time they connect.', { agents: unwakeable.join(', ') })
      : null;

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({
      name: schedule?.name ?? '',
      taskId: schedule?.taskId,
      agent: schedule?.agentId ? `agent:${schedule.agentId}` : schedule?.agentGroupId ? `group:${schedule.agentGroupId}` : ANY_AGENT,
      cronExpression: schedule?.cronExpression ?? '',
      missedExecutionPolicy: schedule?.missedExecutionPolicy ?? 'Skip',
      waitForAgentMinutes: schedule?.waitForAgentMinutes ?? 0,
      wakeAgents: schedule?.wakeAgents ?? false,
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
      waitForAgentMinutes: values.waitForAgentMinutes,
      wakeAgents: values.agent !== ANY_AGENT && values.wakeAgents,
      isActive: values.isActive,
      inputs,
    };
    try {
      if (schedule) await update.mutateAsync({ id: schedule.id, request });
      else await create.mutateAsync(request);
      message.success(schedule ? t('Schedule saved') : t('Schedule {name} created', { name: request.name }));
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not save the schedule')));
    }
  };

  return (
    <Modal
      title={schedule ? t('Edit schedule') : t('New schedule')}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={schedule ? t('Save') : t('Create')}
      okButtonProps={{ loading: create.isPending || update.isPending }}
      width={620}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        <Form.Item name="name" label={t('Name')} rules={[{ required: true, whitespace: true, message: t('Enter a name') }, { max: 100 }]}>
          <Input placeholder={t('e.g. Morning invoice import')} autoFocus />
        </Form.Item>
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item name="taskId" label={t('Task')} rules={[{ required: true, message: t('Choose a task') }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder={t('Task to run')}
              options={tasks.map((task) => ({
                value: task.id,
                label: task.name,
                disabled: task.versionNumber === null,
                title: task.versionNumber === null ? t('Push the task before scheduling it: schedules run its public version') : undefined,
              }))}
            />
          </Form.Item>
          <Form.Item name="agent" label={t('Runs on')}>
            <Select
              showSearch
              optionFilterProp="label"
              onChange={(value: string) => value === ANY_AGENT && form.setFieldValue('wakeAgents', false)}
              options={[
                { value: ANY_AGENT, label: t('Any available agent') },
                ...(groups.length > 0
                  ? [{ label: t('Agent groups'), options: groups.map((group) => ({ value: `group:${group.id}`, label: t('{name} ({count} agents)', { name: group.name, count: group.agents.length }) })) }]
                  : []),
                {
                  label: t('Agents'),
                  options: agents.map((agent) => ({
                    value: `agent:${agent.id}`,
                    // Schedules run on unattended robot agents (Runner license seats).
                    disabled: agent.mode === 'workstation',
                    label:
                      agent.mode === 'workstation'
                        ? t('{name} (workstation: schedules need a robot agent)', { name: agent.name })
                        : agent.approvalStatus !== 'Approved'
                        ? t('{name} (not approved)', { name: agent.name })
                        : agent.status === 'Offline'
                          ? t('{name} (offline)', { name: agent.name })
                          : agent.name,
                  })),
                },
              ]}
            />
          </Form.Item>
        </div>
        <Form.Item name="cronExpression" label={t('When')} rules={[{ required: true, message: t('Choose when to run') }]}>
          <CronBuilder />
        </Form.Item>

        {taskInterface && taskInterface.inputs.length > 0 && (
          <>
            <div className="mb-2" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
              {t('Inputs').toLocaleUpperCase(getLocale())}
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
                  rules={input.isRequired && input.defaultValue === null ? [{ required: true, message: t('{name} is required', { name: input.name }) }] : []}
                >
                  <Input placeholder={input.defaultValue ?? undefined} />
                </Form.Item>
              ))}
            </div>
          </>
        )}

        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item name="waitForAgentMinutes" label={t('If no agent is free at the time')}>
            <Select
              options={[...new Set([...WAIT_CHOICES, waitForAgentMinutes ?? 0])]
                .sort((a, b) => a - b)
                .map((minutes) => ({ value: minutes, label: minutes === 0 ? t('Skip the run') : t('Wait up to {duration}', { duration: formatWait(minutes) }) }))}
              onChange={(minutes: number) => minutes === 0 && form.setFieldValue('wakeAgents', false)}
            />
          </Form.Item>
          <Form.Item
            name="wakeAgents"
            label={t('Wake the machine (Wake-on-LAN)')}
            valuePropName="checked"
            tooltip={t('When the agent is offline at the time, its machine is woken from sleep or switched on. It connects once Windows has started and signed in, so let the run wait a few minutes.')}
          >
            <Switch
              disabled={agent === ANY_AGENT}
              onChange={(checked) => checked && !form.getFieldValue('waitForAgentMinutes') && form.setFieldValue('waitForAgentMinutes', 30)}
            />
          </Form.Item>
        </div>
        {wakeAgents && wakeWarning && (
          <div className="-mt-2 mb-4 rounded-lg px-3 py-2" style={{ background: '#fffbeb', border: '1px solid #fde68a', fontSize: 13, color: '#92400e' }}>
            {wakeWarning}
          </div>
        )}
        <Form.Item
          name="missedExecutionPolicy"
          label={t('If a run is missed')}
          extra={t('A run is missed when the server was not running at the scheduled time.')}
        >
          <Radio.Group
            options={[
              { value: 'Skip', label: t('Skip it') },
              { value: 'RunOnce', label: t('Run once when back (within 24 h)') },
            ]}
          />
        </Form.Item>
        <Form.Item name="isActive" label={t('Active')} valuePropName="checked" className="mb-0">
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
}
