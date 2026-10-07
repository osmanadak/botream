import { useEffect, useMemo } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Radio, Select, Switch, Tag } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { humanizeIdentifier, TEST_OPERATORS, VALUELESS_TEST_OPERATORS, type Command, type TaskTestDto, type TestOperator } from '@task1/shared';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { useTaskTestMutations } from '@/hooks/useTaskTests';

const OPERATOR_LABELS: Record<TestOperator, string> = {
  equals: 'equals',
  notequals: 'does not equal',
  contains: 'contains',
  notcontains: 'does not contain',
  isempty: 'is empty',
  isnotempty: 'is not empty',
  greaterthan: 'is greater than',
  lessthan: 'is less than',
  matches: 'matches (regex)',
};

interface Values {
  name: string;
  isActive: boolean;
  status: 'Completed' | 'Failed';
  errorContains?: string;
  errorType?: 'Business' | 'System' | 'any';
  timeoutSeconds: number;
  outputs: { output?: string; operator: TestOperator; value?: string }[];
  [input: `input:${string}`]: string | undefined;
}

interface TestFormModalProps {
  open: boolean;
  taskId: number;
  /** The editor's commands: their input and output declarations. */
  commands: readonly Command[];
  /** Null creates a new test. */
  test: TaskTestDto | null;
  onClose: () => void;
}

function declarations(commands: readonly Command[], type: 'input' | 'output') {
  const found: { name: string; type: string; default?: string }[] = [];
  for (const command of commands) if (command.type === type && command.params.name) found.push({ name: command.params.name, type: command.params.type ?? 'string', default: command.params.default });
  return found;
}

/** A test: the inputs to run the task with, and what must come out. */
export function TestFormModal({ open, taskId, commands, test, onClose }: TestFormModalProps) {
  const [form] = Form.useForm<Values>();
  const { message } = App.useApp();
  const { create, update } = useTaskTestMutations(taskId, 'local');
  const inputs = useMemo(() => declarations(commands, 'input'), [commands]);
  const outputs = useMemo(() => declarations(commands, 'output'), [commands]);
  const status = Form.useWatch('status', form);

  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue({
      name: test?.name ?? '',
      isActive: test?.isActive ?? true,
      status: test?.expect.status ?? 'Completed',
      errorContains: test?.expect.errorContains,
      errorType: test?.expect.errorType ?? 'any',
      timeoutSeconds: test?.expect.timeoutSeconds ?? 600,
      outputs: test?.expect.outputs ?? (outputs[0] ? [{ output: outputs[0].name, operator: 'equals', value: '' }] : []),
      ...Object.fromEntries(Object.entries(test?.inputs ?? {}).map(([name, value]) => [`input:${name}`, typeof value === 'string' ? value : JSON.stringify(value)])),
    });
  }, [open, test, form, outputs]);

  const submit = async () => {
    const values = await form.validateFields();
    const request = {
      name: values.name.trim(),
      isActive: values.isActive,
      inputs: Object.fromEntries(inputs.map((input) => [input.name, values[`input:${input.name}`]] as const).filter(([, value]) => value !== undefined && value !== '')),
      expect: {
        status: values.status,
        ...(values.status === 'Failed' && values.errorContains?.trim() ? { errorContains: values.errorContains.trim() } : {}),
        ...(values.status === 'Failed' && values.errorType && values.errorType !== 'any' ? { errorType: values.errorType } : {}),
        timeoutSeconds: values.timeoutSeconds,
        outputs: values.status === 'Completed' ? (values.outputs ?? []).filter((row) => row.output).map((row) => ({ output: row.output!, operator: row.operator, value: row.value ?? '' })) : [],
      },
    };
    try {
      if (test) await update.mutateAsync({ id: test.id, request });
      else await create.mutateAsync(request);
      message.success(test ? 'Test saved' : `Test ${request.name} added`);
      onClose();
    } catch (error) {
      message.error(getErrorMessage(error, 'Could not save the test'));
    }
  };

  return (
    <Modal
      open={open}
      title={test ? 'Edit test' : 'New test'}
      okText={test ? 'Save' : 'Add test'}
      onOk={() => void submit()}
      onCancel={onClose}
      confirmLoading={create.isPending || update.isPending}
      width={640}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark="optional" className="pt-2">
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Give the test a name' }, { max: 200 }]}>
          <Input placeholder="e.g. Doubles the amount" autoFocus />
        </Form.Item>

        <div className="mb-2" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
          RUN WITH
        </div>
        {inputs.length === 0 ? (
          <div className="mb-4" style={{ color: palette.textMuted, fontSize: 13 }}>
            The task declares no inputs (<code>input --name</code>): the test runs it as it is.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-4">
            {inputs.map((input) => (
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
              >
                <Input placeholder={input.default ? `Default: ${input.default}` : undefined} />
              </Form.Item>
            ))}
          </div>
        )}

        <div className="mb-2" style={{ fontSize: 12, fontWeight: 600, color: palette.textMuted, letterSpacing: 0.3 }}>
          EXPECT
        </div>
        <Form.Item name="status">
          <Radio.Group
            options={[
              { value: 'Completed', label: 'The run completes' },
              { value: 'Failed', label: 'The run fails (e.g. bad input is refused)' },
            ]}
          />
        </Form.Item>
        {status === 'Failed' ? (
          <div className="grid grid-cols-[1fr_180px] gap-x-4">
            <Form.Item name="errorContains" label="Error message contains">
              <Input placeholder="e.g. negative" />
            </Form.Item>
            <Form.Item name="errorType" label="Error type">
              <Select
                options={[
                  { value: 'any', label: 'Any' },
                  { value: 'Business', label: 'Business (throw)' },
                  { value: 'System', label: 'System' },
                ]}
              />
            </Form.Item>
          </div>
        ) : (
          <Form.List name="outputs">
            {(fields, { add, remove }) => (
              <div className="mb-4 flex flex-col gap-2">
                {fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-[1fr_160px_1fr_32px] items-start gap-2">
                    <Form.Item name={[field.name, 'output']} className="mb-0" rules={[{ required: true, message: 'Choose an output' }]}>
                      <Select placeholder="Output" options={outputs.map((output) => ({ value: output.name, label: output.name }))} />
                    </Form.Item>
                    <Form.Item name={[field.name, 'operator']} className="mb-0" initialValue="equals">
                      <Select options={TEST_OPERATORS.map((operator) => ({ value: operator, label: OPERATOR_LABELS[operator] ?? humanizeIdentifier(operator) }))} />
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate>
                      {() => (
                        <Form.Item name={[field.name, 'value']} className="mb-0">
                          <Input disabled={VALUELESS_TEST_OPERATORS.includes(form.getFieldValue(['outputs', field.name, 'operator']) as TestOperator)} placeholder="Value" />
                        </Form.Item>
                      )}
                    </Form.Item>
                    <Button type="text" icon={<DeleteOutlined />} onClick={() => remove(field.name)} aria-label="Remove check" />
                  </div>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({ output: outputs[0]?.name, operator: 'equals', value: '' })} disabled={outputs.length === 0}>
                  {outputs.length === 0 ? 'The task declares no outputs (output --name)' : 'Check an output'}
                </Button>
              </div>
            )}
          </Form.List>
        )}
        <div className="grid grid-cols-2 gap-x-4">
          <Form.Item name="timeoutSeconds" label="The run may take up to">
            <InputNumber min={10} max={86400} addonAfter="s" className="w-full" />
          </Form.Item>
          <Form.Item name="isActive" label="Active (run with all tests)" valuePropName="checked">
            <Switch />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
}
