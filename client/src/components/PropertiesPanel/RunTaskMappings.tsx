import { App, Alert, Button, Form, Input, Skeleton, Tooltip } from 'antd';
import { DeleteOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { ERROR_TO_PARAM, ON_ERROR_PARAM, referenceTo, resolveTaskReference, type CommandParams, type DeclaredVariable, type ParamDefinition } from '@botream/shared';
import { useFolders, useTaskInterface, useTaskList } from '@/hooks/useTasks';
import { t } from '@/i18n';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';
import { ParamField } from './ParamField';

interface RunTaskMappingsProps {
  params: CommandParams;
  variables: readonly DeclaredVariable[];
  onChange: (params: CommandParams) => void;
}

const OUTPUT_SUFFIX = 'To';

function SectionTitle({ children, hint }: { children: string; hint: string }) {
  return (
    <div className="mt-2 mb-2">
      <div style={{ fontWeight: 600, color: palette.textStrong, fontSize: 13 }}>{children}</div>
      <div style={{ color: palette.textSubtle, fontSize: 12 }}>{hint}</div>
    </div>
  );
}

/**
 * Input/output mappings for `runtask`, driven by the called task's declared inputs and outputs:
 * inputs are `--inputName:value`, outputs are `--outputNameTo:localVariable`.
 */
export function RunTaskMappings({ params, variables, onChange }: RunTaskMappingsProps) {
  const { message } = App.useApp();
  const taskName = params.name?.trim();
  const { data: tasks } = useTaskList({});
  const { data: folders } = useFolders();
  const currentTaskId = useEditorStore((state) => state.taskId);
  // Same rule as the server: a folder path, a name in this task's folder, or the only task of that name.
  const resolved =
    taskName && tasks && folders
      ? resolveTaskReference(taskName, tasks.find((task) => task.id === currentTaskId)?.folderId ?? null, tasks, folders)
      : undefined;
  const target = resolved && 'task' in resolved ? resolved.task : undefined;
  const { data: contract, isPending } = useTaskInterface(target?.id);

  const setMapping = (key: string, value: string | undefined) => {
    const next = { ...params };
    if (value === undefined || value === '') delete next[key];
    else next[key] = value;
    onChange(next);
  };

  if (!taskName) {
    return <div style={{ color: palette.textSubtle, fontSize: 13 }} className="mb-4">{t('Choose a task to map its inputs and outputs.')}</div>;
  }
  if (resolved && 'error' in resolved) {
    return <Alert className="mb-4" type="warning" showIcon message={resolved.error} />;
  }
  if (isPending || !contract) return <Skeleton active paragraph={{ rows: 3 }} />;

  const inputNames = new Set(contract.inputs.map((input) => input.name));
  const outputKeys = new Set(contract.outputs.map((output) => `${output.name}${OUTPUT_SUFFIX}`));
  // --onerror / --errorto are the command's on-error option, not mappings.
  const unknown = Object.keys(params).filter((key) => key !== 'name' && key !== ON_ERROR_PARAM && key !== ERROR_TO_PARAM && !inputNames.has(key) && !outputKeys.has(key));

  /** Fills only empty mappings: inputs from same-named variables, outputs into same-named variables. */
  const autoMap = () => {
    const known = new Set(variables.map((variable) => variable.name.toLowerCase()));
    const next = { ...params };
    let mapped = 0;
    for (const input of contract.inputs) {
      if (next[input.name] === undefined && known.has(input.name.toLowerCase())) {
        next[input.name] = referenceTo(input.name);
        mapped++;
      }
    }
    for (const output of contract.outputs) {
      const key = `${output.name}${OUTPUT_SUFFIX}`;
      if (next[key] === undefined) {
        next[key] = output.name;
        mapped++;
      }
    }
    onChange(next);
    message.info(mapped === 0 ? t('Nothing left to map automatically') : mapped === 1 ? t('Mapped 1 field') : t('Mapped {count} fields', { count: mapped }));
  };

  return (
    <div className="mb-2">
      <div className="mb-1 flex items-center justify-between">
        <span style={{ fontWeight: 600, color: palette.textStrong }}>{t('Mappings')}</span>
        <Tooltip title={t('Inputs take same-named variables of this task; outputs go to same-named variables. Only empty fields are filled.')}>
          <Button size="small" icon={<ThunderboltOutlined />} onClick={autoMap} disabled={contract.inputs.length + contract.outputs.length === 0}>
            {t('Auto map')}
          </Button>
        </Tooltip>
      </div>

      {contract.inputs.length + contract.outputs.length === 0 && (
        <div style={{ color: palette.textSubtle, fontSize: 13 }} className="mb-3">
          {t('“{task}” declares no inputs or outputs.', { task: target?.name })}
        </div>
      )}

      {contract.inputs.length > 0 && (
        <>
          <SectionTitle hint={t('Values passed into the called task')}>{t('Inputs')}</SectionTitle>
          {contract.inputs.map((input) => {
            const definition: ParamDefinition = {
              name: input.name,
              kind: 'value',
              required: input.isRequired,
              ...(input.defaultValue !== null ? { default: input.defaultValue } : {}),
            };
            return (
              <Form.Item
                key={input.name}
                label={<span style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }}>{input.name}</span>}
                required={input.isRequired}
                extra={input.type}
                className="mb-3"
              >
                <ParamField definition={definition} value={params[input.name]} variables={variables} onChange={(value) => setMapping(input.name, value)} />
              </Form.Item>
            );
          })}
        </>
      )}

      {contract.outputs.length > 0 && (
        <>
          <SectionTitle hint={t('Variables of this task that receive the results')}>{t('Outputs')}</SectionTitle>
          {contract.outputs.map((output) => {
            const key = `${output.name}${OUTPUT_SUFFIX}`;
            return (
              <Form.Item
                key={key}
                label={<span style={{ fontFamily: "'Cascadia Code', Consolas, monospace" }}>{output.name} →</span>}
                extra={output.type}
                className="mb-3"
              >
                <ParamField
                  definition={{ name: key, kind: 'identifier' }}
                  value={params[key]}
                  variables={variables}
                  onChange={(value) => setMapping(key, value)}
                />
              </Form.Item>
            );
          })}
        </>
      )}

      {unknown.length > 0 && (
        <>
          <SectionTitle hint={t('Not declared by the called task; they will be ignored')}>{t('Other mappings')}</SectionTitle>
          {unknown.map((key) => (
            <div key={key} className="mb-2 flex gap-2">
              <Input value={key} disabled className="w-2/5" />
              <Input value={params[key]} disabled />
              <Button type="text" icon={<DeleteOutlined />} aria-label={t('Remove {name}', { name: key })} onClick={() => setMapping(key, undefined)} />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
