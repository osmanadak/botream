import { useEffect } from 'react';
import { Alert, App, Checkbox, Form, Input, Modal, Select, Tag } from 'antd';
import { findNode, summarizeCommand, type AgentDto, type Command, type ExecutionDto, type TaskDetailDto } from '@task1/shared';
import { commandLabel } from '@/components/Editor/commandVisuals';
import { RunsBlockedAlert } from '@/components/License/RunsBlockedAlert';
import { useAgents, useExecutionMutations } from '@/hooks/useExecutions';
import { useRunsBlocked } from '@/hooks/useLicense';
import { useAuthStore } from '@/store/authStore';
import { useEditorStore } from '@/store/editorStore';
import { getLocale, t } from '@/i18n';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';

const ANY_AGENT = 'any';

const STATUS_COLORS: Record<AgentDto['status'], string> = {
  Online: palette.success,
  Busy: palette.warning,
  Offline: palette.textSubtle,
  Error: palette.danger,
};

const STATUS_LABELS: Record<AgentDto['status'], string> = {
  Online: t('Online'),
  Busy: t('Busy'),
  Offline: t('Offline'),
  Error: t('Error'),
};

function AgentOption({ agent }: { agent: AgentDto }) {
  return (
    <span className="flex items-center gap-2">
      <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_COLORS[agent.status] }} />
      <span className="truncate">{agent.name}</span>
      {agent.mode === 'workstation' && <Tag style={{ marginInlineEnd: 0 }}>{t('Workstation')}</Tag>}
      <span className="ml-auto" style={{ color: palette.textSubtle, fontSize: 12 }}>
        {agent.approvalStatus === 'Approved' ? STATUS_LABELS[agent.status] : t('Not approved')}
      </span>
    </span>
  );
}

/** Where a "run to here" stops, and what to do there. */
function StopPoint({ id }: { id: string }) {
  const command = useEditorStore((state) => findNode(state.commands, id)?.node as Command | undefined);
  if (!command) return null;
  const summary = summarizeCommand(command);
  return (
    <Alert
      className="mb-4"
      type="info"
      showIcon
      message={
        <span>
          {t('Stops before')} <strong>{commandLabel(command.type)}</strong>
          {summary ? ` · ${summary}` : ''}
        </span>
      }
      description={t('There, Run this block now ({shortcut}) tries the selected blocks in the stopped run, with its open browsers and variables, as often as you change them: no need to start over.', { shortcut: 'Ctrl+Shift+Enter' })}
    />
  );
}

/** Where a "run from here" starts, and what it skips. */
function StartPoint({ id }: { id: string }) {
  const command = useEditorStore((state) => findNode(state.commands, id)?.node as Command | undefined);
  if (!command) return null;
  const summary = summarizeCommand(command);
  return (
    <Alert
      className="mb-4"
      type="info"
      showIcon
      message={
        <span>
          {t('Starts at')} <strong>{commandLabel(command.type)}</strong>
          {summary ? ` · ${summary}` : ''}
        </span>
      }
      description={t('The commands above it are skipped; input, output and set declarations with a type still run, so their variables exist.')}
    />
  );
}

interface RunTaskModalProps {
  task: TaskDetailDto;
  open: boolean;
  /** Debug: the run stops at these breakpoints and can be stepped through from the editor. */
  debug?: { breakpoints: readonly string[]; stopAt?: string };
  /** Run from here: the main-level command (or step) the run starts at. */
  startAt?: string;
  onClose: () => void;
  onStarted: (execution: ExecutionDto) => void;
}

function runTitle(task: TaskDetailDto, debug: RunTaskModalProps['debug'], startAt: string | undefined): string {
  const name = task.workspace === 'local' ? t('{name} (local copy)', { name: task.name }) : task.name;
  if (debug?.stopAt) return startAt ? t('Run to here: {task} from here', { task: name }) : t('Run to here: {task}', { task: name });
  if (debug) return startAt ? t('Debug {task} from here', { task: name }) : t('Debug {task}', { task: name });
  return startAt ? t('Run {task} from here', { task: name }) : t('Run {task}', { task: name });
}

/** Chooses the agent and fills the task's inputs, then starts the saved version. */
export function RunTaskModal({ task, open, debug, startAt, onClose, onStarted }: RunTaskModalProps) {
  const [form] = Form.useForm<Record<string, string | boolean | undefined>>();
  const { message } = App.useApp();
  const { data: agents = [], isPending: agentsLoading } = useAgents(open);
  const canEditTasks = useAuthStore((state) => state.can('tasks.edit'));
  const managesAgents = useAuthStore((state) => state.can('agents.manage'));
  const userId = useAuthStore((state) => state.user?.id);
  // A workstation is its owner's machine: only they (who edit tasks) and agent managers run on it.
  const mayUse = (agent: (typeof agents)[number]) => agent.mode !== 'workstation' || (canEditTasks && (managesAgents || agent.owner?.id === userId));
  const { start } = useExecutionMutations();
  const available = agents.filter((agent) => agent.status === 'Online' && agent.approvalStatus === 'Approved');
  const { blocked: licenseBlocked } = useRunsBlocked();

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({
      agent: ANY_AGENT,
      pauseOnError: true,
      ...Object.fromEntries(task.inputs.map((input) => [`input:${input.name}`, input.defaultValue ?? undefined])),
    });
  }, [open, task, form]);

  const submit = async () => {
    const values = await form.validateFields();
    const inputs = Object.fromEntries(
      task.inputs
        .map((input) => [input.name, values[`input:${input.name}`]] as const)
        .filter(([, value]) => value !== undefined && value !== ''),
    );
    try {
      const execution = await start.mutateAsync({
        taskId: task.id,
        agentId: values.agent === ANY_AGENT ? undefined : Number(values.agent),
        inputs,
        ...(debug ? { debug: { breakpoints: [...debug.breakpoints], pauseOnError: values.pauseOnError === true } } : {}),
        ...(startAt ? { startAt } : {}),
        // The editor runs what it shows: the local copy, or the public version.
        workspace: task.workspace,
      });
      onStarted(execution);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, t('Could not start the task')));
    }
  };

  return (
    <Modal
      title={runTitle(task, debug, startAt)}
      open={open}
      onCancel={onClose}
      onOk={() => void submit()}
      okText={debug ? t('Start debugging') : t('Run')}
      okButtonProps={{ loading: start.isPending, disabled: licenseBlocked || (!agentsLoading && available.length === 0) }}
      destroyOnHidden
    >
      <RunsBlockedAlert className="mb-4 mt-2" />
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        {startAt && <StartPoint id={startAt} />}
        {debug?.stopAt && <StopPoint id={debug.stopAt} />}
        <Form.Item
          name="agent"
          label={t('Agent')}
          extra={!agentsLoading && available.length === 0 ? t('No agent is online. Start the Botream Agent on a machine first.') : undefined}
        >
          <Select
            loading={agentsLoading}
            options={[
              { value: ANY_AGENT, label: t('Any available agent ({count} online)', { count: available.length }) },
              ...agents.map((agent) => ({
                value: String(agent.id),
                label: <AgentOption agent={agent} />,
                disabled: agent.status !== 'Online' || agent.approvalStatus !== 'Approved' || !mayUse(agent),
                title: mayUse(agent) ? undefined : t("Another person's workstation: only its owner and agent managers run tasks on it"),
              })),
            ]}
          />
        </Form.Item>
        {debug && (
          <>
            <div className="mb-3" style={{ color: palette.textMuted, fontSize: 13 }}>
              {debug.stopAt
                ? null
                : debug.breakpoints.length === 0
                ? t('No breakpoints: the run stops only at an error (or when you press Pause). Add breakpoints with F9 or the dot left of a block.')
                : debug.breakpoints.length === 1
                ? t('The run stops before 1 breakpoint.')
                : t('The run stops before {count} breakpoints.', { count: debug.breakpoints.length })}
            </div>
            <Form.Item name="pauseOnError" valuePropName="checked" className="mb-2">
              <Checkbox>{t('Stop at errors no catch handles (to look at the variables)')}</Checkbox>
            </Form.Item>
          </>
        )}
        {task.inputs.length > 0 && (
          <div className="mb-2 mt-4" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
            {t('Inputs').toLocaleUpperCase(getLocale())}
          </div>
        )}
        {task.inputs.map((input) => (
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
            {input.type === 'boolean' ? (
              <Select allowClear options={[{ value: 'true', label: t('Yes (true)') }, { value: 'false', label: t('No (false)') }]} />
            ) : (
              <Input placeholder={input.type === 'number' ? '0' : undefined} />
            )}
          </Form.Item>
        ))}
      </Form>
    </Modal>
  );
}
